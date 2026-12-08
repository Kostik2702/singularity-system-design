import '@xyflow/react/dist/style.css';
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  ReactFlow,
  useReactFlow,
  useViewportStore,
  type EdgeTypes,
  type IsValidConnection,
  type NodeTypes,
  type OnBeforeDelete,
  type OnConnect,
  type OnConnectEnd,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from '../i18n';
import { useEditor, type EditorSelection } from '../editor';
import { newId } from '../model';
import type { ModelError } from '../model/ops';
import { CanvasProvider, useHasCanvasProvider } from './canvas-api';
import { nodeIdAtRelease } from './connection-end';
import { isOverlayOpen } from './delete-keys';
import { LabelLayerContext } from './edge-label';
import { FlowEdge } from './flow-edge';
import {
  FLOW_EDGE_TYPE,
  LOOP_EDGE_TYPE,
  createFlowEdges,
  labelLayer as labelLayerOf,
} from './flow-edges';
import {
  FLOW_NODE_TYPE,
  createFlowNodes,
  type Point,
  type SchemaFlowNode,
  type SpokenNames,
} from './flow-nodes';
import {
  acceptsNodeDrag,
  canConnect,
  handleConnect,
  handleConnectionEnd,
  handleDelete,
  handleDrop,
  handleEdgeChanges,
  handleNodeChanges,
  type CommandDeps,
} from './handlers';
import { DOT_GAP, DOT_RADIUS, EDGE_STROKE_SELECTED, FIT_VIEW_MAX_ZOOM, SNAP_STEP } from './metrics';
import { HandlesContext, SchemaNode } from './schema-node';
import { SelfLoopEdge } from './self-loop-edge';
import { WaypointCommandContext, type WaypointCommandSender } from './waypoint-handles';

const NODE_TYPES: NodeTypes = { [FLOW_NODE_TYPE]: SchemaNode };
const EDGE_TYPES: EdgeTypes = { [FLOW_EDGE_TYPE]: FlowEdge, [LOOP_EDGE_TYPE]: SelfLoopEdge };
const SNAP_GRID: [number, number] = [SNAP_STEP, SNAP_STEP];
const DELETE_KEYS = ['Delete', 'Backspace'];
const FIT_VIEW_OPTIONS = { maxZoom: FIT_VIEW_MAX_ZOOM };
const PRO_OPTIONS = { hideAttribution: true };
const CONNECTION_LINE_STYLE = { stroke: 'var(--color-accent)', strokeWidth: EDGE_STROKE_SELECTED };

export interface CanvasProps {
  /**
   * An editor command the canvas sent was rejected. The canvas already shows the editor state again;
   * this is the hook to tell the user. Defaults to `console.error`.
   */
  onCommandRejected?: (error: ModelError) => void;
  /**
   * Whether the connection points can show. False is for a picture of the sheet: they are out of
   * sight even under the pointer. Defaults to true.
   */
  handles?: boolean;
}

/**
 * The view of the sheet as `data-canvas-viewport="x,y,zoom"` on an element of its own, so that
 * whoever draws the sheet off screen can tell when it has been placed and stopped moving.
 */
function ViewportMark() {
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  return <span hidden data-canvas-viewport={`${x},${y},${zoom}`} />;
}

function logRejected(error: ModelError): void {
  console.error(error);
}

/** The sheet: draws the nodes and edges of the editor's schema and turns gestures into editor commands. */
export function Canvas(props: CanvasProps) {
  const hasProvider = useHasCanvasProvider();
  if (hasProvider) return <Sheet {...props} />;
  return (
    <CanvasProvider>
      <Sheet {...props} />
    </CanvasProvider>
  );
}

const EMPTY_DRAGGED: ReadonlyMap<string, Point> = new Map();

function Sheet({ onCommandRejected = logRejected, handles = true }: CanvasProps) {
  const { t } = useTranslation();
  const schema = useEditor((state) => state.schema);
  const selection = useEditor((state) => state.selection);
  const dispatch = useEditor((state) => state.dispatch);
  const select = useEditor((state) => state.select);
  const { screenToFlowPosition } = useReactFlow();
  // React Flow keeps `fitView` queued until the first node is measured, so on an empty sheet it
  // would fit the view around the first node dropped and move it away from the pointer. A sheet
  // is built per opened schema, so the choice is made once, when it opens.
  const [fitOnOpen] = useState(() => schema.nodes.length > 0);
  const [dragged, setDragged] = useState<ReadonlyMap<string, Point>>(EMPTY_DRAGGED);
  // The handler tells a key press from the end of a drag by whether a stream came before, so it
  // must read the held positions as of the last change, not as of the last render.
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
  const spoken = useMemo<SpokenNames>(
    () => ({
      node: (name) => t('editor.canvas.node', { name }),
      edge: (name, source, target) =>
        name === undefined
          ? t('editor.canvas.edgeUnnamed', { source, target })
          : t('editor.canvas.edge', { name, source, target }),
    }),
    [t],
  );
  const flowNodes = useMemo(() => createFlowNodes(spoken), [spoken]);
  const flowEdges = useMemo(() => createFlowEdges(spoken), [spoken]);
  const nodes = useMemo(
    () => flowNodes(schema, new Set(selection.nodes), dragged),
    [flowNodes, schema, selection, dragged],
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
  const currentSelection = useRef(selection);
  useEffect(() => {
    currentSelection.current = selection;
  }, [selection]);
  const selectionDeps = useMemo(
    () => ({
      getSelection: () => currentSelection.current,
      select: (next: EditorSelection) => {
        currentSelection.current = next;
        select(next);
      },
    }),
    [select],
  );

  // The handlers below read the schema as of the last render through this, so that they keep their
  // identity while the schema changes: a new handler makes React Flow take the whole sheet in again.
  const currentSchema = useRef(schema);
  useEffect(() => {
    currentSchema.current = schema;
  }, [schema]);
  const getSchema = useCallback(() => currentSchema.current, []);

  const deps = useMemo<CommandDeps>(
    () => ({ dispatch, onRejected: onCommandRejected }),
    [dispatch, onCommandRejected],
  );

  const sendWaypoints = useCallback<WaypointCommandSender>(
    (command, options) => {
      const result = dispatch(command, options);
      if (!result.ok) onCommandRejected(result.error);
    },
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
      }),
    [deps, selectionDeps, getSchema, updateDragged],
  );

  const onEdgesChange = useCallback<OnEdgesChange>(
    (changes) => handleEdgeChanges(changes.toArray(), selectionDeps),
    [selectionDeps],
  );

  const isValidConnection = useCallback<IsValidConnection>(
    (connection) => 'source' in connection && canConnect(currentSchema.current, connection),
    [],
  );

  const onConnect = useCallback<OnConnect>(
    (connection) => handleConnect(connection, { ...deps, getSchema, newId: () => newId('e') }),
    [deps, getSchema],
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
        { ...deps, getSchema, newId: () => newId('e') },
      ),
    [deps, getSchema],
  );

  // React Flow would remove the nodes itself; the editor owns the schema, so it is told instead.
  // It listens for the key on the document, so a window above the sheet must be checked here.
  const onBeforeDelete = useCallback<OnBeforeDelete<SchemaFlowNode>>(
    async ({ nodes: doomed, edges: removed }) => {
      if (isOverlayOpen()) return false;
      handleDelete(
        { nodes: doomed.map((node) => node.id), edges: removed.map((edge) => edge.id) },
        { ...deps, getSchema },
      );
      return false;
    },
    [deps, getSchema],
  );

  const onDragOver = useCallback((event: DragEvent) => {
    if (!acceptsNodeDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const onDrop = useCallback(
    (event: DragEvent) =>
      handleDrop(event, {
        ...deps,
        // the corner is snapped once, in handleDrop; snapping the pointer here too would add the errors up
        toFlowPosition: (screenPoint) => screenToFlowPosition(screenPoint, { snapToGrid: false }),
        newId: () => newId('n'),
      }),
    [deps, screenToFlowPosition],
  );

  return (
    <HandlesContext value={handles}>
      <WaypointCommandContext value={sendWaypoints}>
        <LabelLayerContext value={labelLayer}>
          <ReactFlow
            data-testid="canvas"
            aria-label={t('editor.canvas.label')}
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onConnectEnd={onConnectEnd}
            isValidConnection={isValidConnection}
            connectionMode={ConnectionMode.Loose}
            connectionLineType={ConnectionLineType.SmoothStep}
            connectionLineStyle={CONNECTION_LINE_STYLE}
            proOptions={PRO_OPTIONS}
            onBeforeDelete={onBeforeDelete}
            deleteKeyCode={DELETE_KEYS}
            onDragOver={onDragOver}
            onDrop={onDrop}
            snapToGrid
            snapGrid={SNAP_GRID}
            fitView={fitOnOpen}
            fitViewOptions={FIT_VIEW_OPTIONS}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={DOT_GAP}
              size={DOT_RADIUS * 2}
              color="var(--color-grid)"
              bgColor="var(--color-canvas)"
            />
            <ViewportMark />
          </ReactFlow>
        </LabelLayerContext>
      </WaypointCommandContext>
    </HandlesContext>
  );
}
