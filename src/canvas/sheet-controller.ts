import {
  useReactFlow,
  useReactFlowStoreApi,
  type IsValidConnection,
  type OnBeforeDelete,
  type OnConnect,
  type OnConnectEnd,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from 'react';
import type { Viewport } from '../common/types/canvas/canvas-api';
import type { CommandDeps } from '../common/types/canvas/command-deps';
import type { SchemaFlowNode } from '../common/types/canvas/flow-nodes';
import type { Point } from '../common/types/canvas/point';
import type { WaypointCommandSender } from '../common/types/canvas/sheet-context';
import type { EditorSelection } from '../common/types/editor/editor-selection';
import { useTranslation } from '../i18n';
import { createCommandRunner, useEditor } from '../editor';
import { ID_PREFIX, newId } from '../model';
import type { ModelError } from '../model/ops';
import { canConnect, handleConnect, handleConnectionEnd } from './connect';
import { nodeIdAtRelease } from './connection-end';
import { handleDelete } from './delete';
import { isOverlayOpen, isSheetUnavailable } from './delete-keys';
import { labelLayer as labelLayerOf } from './edge-style';
import { createFlowEdges } from './flow-edges';
import { createFlowNodes } from './flow-nodes';
import { NO_DRAG } from './geometry';
import { handleNodeChanges } from './node-moves';
import { placeClear } from './keep-clear';
import { acceptsNodeDrag, handleDrop } from './palette-drop';
import { handleEdgeChanges } from './selection-changes';
import { spokenNames } from './spoken-names';

/**
 * A ref that holds `value` as of the last render. For a callback that must keep its identity while
 * the value changes: it reads the ref when it runs. The ref is written after the render is committed.
 */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);

  useEffect(() => {
    ref.current = value;
  }, [value]);

  return ref;
}

/**
 * Puts the focus back on the sheet after the bend at `index` (of `count`, before the removal) is
 * removed. After Delete the focus must not fall back to the page: the edge is still selected, and the
 * next Delete there would remove the edge. A bend that is not the last is replaced at its place by the
 * next one, which the keyed handles keep as the same element; the last one hands the focus to the
 * previous bend; the only one hands it to the edge.
 */
export function focusAfterRemoval(element: Element, index: number, count: number): void {
  const siblings = element.parentElement?.querySelectorAll<SVGElement>('[data-waypoint-index]');
  const neighbour = index === count - 1 ? siblings?.[index - 1] : undefined;

  (neighbour ?? (count === 1 ? element.closest<SVGElement>('.react-flow__edge') : null))?.focus();
}

/**
 * What the sheet draws and how it answers React Flow: the nodes and edges made from the editor's
 * state, the layer of names, and the handlers that turn gestures into editor commands. Every handler
 * keeps its identity while the schema changes (it reads the schema through `useLatest`): a new handler
 * makes React Flow take the whole sheet in again.
 */
export function useSheetController(
  onCommandRejected: (error: ModelError) => void,
  keepClearOf?: RefObject<Element | null>,
  initialViewport?: Viewport,
) {
  const { t } = useTranslation();
  const schema = useEditor((state) => state.schema);
  const selection = useEditor((state) => state.selection);
  const dispatch = useEditor((state) => state.dispatch);
  const select = useEditor((state) => state.select);
  const { screenToFlowPosition } = useReactFlow();
  const flow = useReactFlowStoreApi();
  // React Flow keeps `fitView` queued until the first node is measured, so on an empty sheet it
  // would fit the view around the first node dropped and move it away from the pointer. A sheet
  // is built per opened schema, so the choice is made once, when it opens. A given view is kept as it is.
  const [fitOnOpen] = useState(() => schema.nodes.length > 0 && initialViewport === undefined);
  const [dragged, setDragged] = useState<ReadonlyMap<string, Point>>(NO_DRAG);
  // The handler tells a key press from the end of a drag by whether a stream came before, so it
  // must read the held positions as of the last change, not as of the last render. That is why this
  // is written at once, not after the render like `useLatest`.
  const draggedRef = useRef(dragged);
  const updateDragged = useCallback(
    (update: (previous: ReadonlyMap<string, Point>) => ReadonlyMap<string, Point>) => {
      draggedRef.current = update(draggedRef.current);
      setDragged(draggedRef.current);
    },
    [],
  );

  // The converters remember the objects they made for this sheet, and hand the same ones out while
  // their inputs stay the same: React Flow redraws what it is given a new object for.
  // `t` keeps its identity until the language changes, which is when the spoken names must be made anew
  const spoken = useMemo(() => spokenNames(t), [t]);
  const flowNodes = useMemo(() => createFlowNodes(spoken), [spoken]);
  const flowEdges = useMemo(() => createFlowEdges(spoken), [spoken]);
  // how many times each node has been handed to React Flow anew (`NodeChangeDeps.resync`)
  const [renewed, setRenewed] = useState<ReadonlyMap<string, number>>(() => new Map());
  const resync = useCallback((ids: readonly string[]) => {
    setRenewed((previous) => {
      const next = new Map(previous);

      for (const id of ids) {
        next.set(id, (next.get(id) ?? 0) + 1);
      }

      return next;
    });
  }, []);
  const nodes = useMemo(
    () => flowNodes(schema, new Set(selection.nodes), dragged, renewed),
    [flowNodes, schema, selection, dragged, renewed],
  );
  const edges = useMemo(
    () => flowEdges(schema, new Set(selection.edges), dragged),
    [flowEdges, schema, selection, dragged],
  );
  // not in the edges: a layer that moved would make every edge new (see `LabelLayerContext`)
  const labelLayer = useMemo(
    () => labelLayerOf(schema, new Set(selection.edges), new Set(selection.nodes)),
    [schema, selection],
  );

  // A click reports its node and edge changes in the same tick, before this component renders
  // again: the second report must see what the first one wrote, so the selection is kept here too.
  const selectionRef = useLatest(selection);
  const selectionDeps = useMemo(
    () => ({
      getSelection: () => selectionRef.current,
      select: (next: EditorSelection) => {
        selectionRef.current = next;
        select(next);
      },
    }),
    [select, selectionRef],
  );

  const schemaRef = useLatest(schema);
  const getSchema = useCallback(() => schemaRef.current, [schemaRef]);

  const deps = useMemo<CommandDeps>(
    () => ({ dispatch, onRejected: onCommandRejected }),
    [dispatch, onCommandRejected],
  );
  const connectDeps = useMemo(
    () => ({ ...deps, getSchema, newId: () => newId(ID_PREFIX.edge) }),
    [deps, getSchema],
  );

  const sendWaypoints = useMemo<WaypointCommandSender>(
    () => createCommandRunner(dispatch, onCommandRejected),
    [dispatch, onCommandRejected],
  );

  const onNodesChange = useCallback<OnNodesChange<SchemaFlowNode>>(
    (changes) =>
      handleNodeChanges(changes.toArray(), {
        ...deps,
        ...selectionDeps,
        getSchema,
        getDragged: () => draggedRef.current,
        setDragged: updateDragged,
        resync,
      }),
    [deps, selectionDeps, getSchema, updateDragged, resync],
  );

  const onEdgesChange = useCallback<OnEdgesChange>(
    (changes) => handleEdgeChanges(changes.toArray(), selectionDeps),
    [selectionDeps],
  );

  const isValidConnection = useCallback<IsValidConnection>(
    (connection) => 'source' in connection && canConnect(getSchema(), connection),
    [getSchema],
  );

  const onConnect = useCallback<OnConnect>(
    (connection) => handleConnect(connection, connectDeps),
    [connectDeps],
  );

  // a drop on a point arrives in `onConnect`; only a drop on the body of a node is handled here, and
  // the node is the one under the point where the drag ended, not `event.target` (a touch's target is
  // where it began; a name of an edge may lie on the node)
  const onConnectEnd = useCallback<OnConnectEnd>(
    (event, state) =>
      handleConnectionEnd(
        {
          from: state.fromNode?.id ?? null,
          onHandle: state.toHandle !== null,
          over: nodeIdAtRelease(event),
        },
        connectDeps,
      ),
    [connectDeps],
  );

  // React Flow would remove the nodes itself; the editor owns the schema, so it is told instead.
  // It listens for the key on the document, so a window above the sheet and a sheet that is shown as
  // unavailable must be checked here. The key itself stays listened to: React Flow remembers a held
  // key, and one that stopped being listened to would delete on its repeat or stay stuck.
  const onBeforeDelete = useCallback<OnBeforeDelete<SchemaFlowNode>>(
    async ({ nodes: doomed, edges: removed }) => {
      if (isOverlayOpen() || isSheetUnavailable(flow.optionsStore.getState().domNode)) {
        return false;
      }

      handleDelete(
        { nodes: doomed.map((node) => node.id), edges: removed.map((edge) => edge.id) },
        { ...deps, getSchema },
      );

      return false;
    },
    [deps, getSchema, flow],
  );

  const onDragOver = useCallback((event: DragEvent) => {
    if (!acceptsNodeDrag(event)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const keepClearRef = useLatest(keepClearOf);
  const onDrop = useCallback(
    (event: DragEvent) => {
      // the corner is snapped once, in handleDrop; snapping the pointer here too would add the errors up
      const toFlowPosition = (screenPoint: Point) =>
        screenToFlowPosition(screenPoint, { snapToGrid: false });

      handleDrop(event, {
        ...deps,
        getSchema,
        select: selectionDeps.select,
        toFlowPosition,
        newId: () => newId(ID_PREFIX.node),
        // the sheet is the element the handler is on; whatever lies over it hides a node under it
        cornerAt: placeClear(
          event.currentTarget,
          keepClearRef.current?.current ?? null,
          toFlowPosition,
        ),
      });
    },
    [deps, getSchema, selectionDeps, screenToFlowPosition, keepClearRef],
  );

  return {
    fitOnOpen,
    nodes,
    edges,
    labelLayer,
    sendWaypoints,
    onNodesChange,
    onEdgesChange,
    onConnect,
    onConnectEnd,
    isValidConnection,
    onBeforeDelete,
    onDragOver,
    onDrop,
  };
}
