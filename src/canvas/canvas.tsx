import '@xyflow/react/dist/style.css';
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  useReactFlow,
  type NodeTypes,
  type OnBeforeDelete,
  type OnNodesChange,
} from '@xyflow/react';
import { useCallback, useMemo, useState, type DragEvent } from 'react';
import { useTranslation } from '../i18n';
import { useEditor } from '../editor';
import { newId } from '../model';
import type { ModelError } from '../model/ops';
import { CanvasProvider, useHasCanvasProvider } from './canvas-api';
import { FLOW_NODE_TYPE, toFlowNodes, type Point, type SchemaFlowNode } from './flow-nodes';
import {
  acceptsNodeDrag,
  handleDelete,
  handleDrop,
  handleNodeChanges,
  type CommandDeps,
} from './handlers';
import { DOT_GAP, FIT_VIEW_MAX_ZOOM, SNAP_STEP } from './metrics';
import { SchemaNode } from './schema-node';

const NODE_TYPES: NodeTypes = { [FLOW_NODE_TYPE]: SchemaNode };
const SNAP_GRID: [number, number] = [SNAP_STEP, SNAP_STEP];
const DELETE_KEYS = ['Delete', 'Backspace'];
const FIT_VIEW_OPTIONS = { maxZoom: FIT_VIEW_MAX_ZOOM };

export interface CanvasProps {
  /**
   * An editor command the canvas sent was rejected. The canvas already shows the editor state again;
   * this is the hook to tell the user. Defaults to `console.error`.
   */
  onCommandRejected?: (error: ModelError) => void;
}

function logRejected(error: ModelError): void {
  console.error(error);
}

/** The sheet: draws the nodes of the editor's schema and turns gestures into editor commands. */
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

function Sheet({ onCommandRejected = logRejected }: CanvasProps) {
  const { t } = useTranslation();
  const schema = useEditor((state) => state.schema);
  const selection = useEditor((state) => state.selection);
  const dispatch = useEditor((state) => state.dispatch);
  const select = useEditor((state) => state.select);
  const { screenToFlowPosition } = useReactFlow();
  const [dragged, setDragged] = useState<ReadonlyMap<string, Point>>(EMPTY_DRAGGED);

  const nodes = useMemo(
    () => toFlowNodes(schema, new Set(selection.nodes), dragged),
    [schema, selection, dragged],
  );

  const deps = useMemo<CommandDeps>(
    () => ({ dispatch, onRejected: onCommandRejected }),
    [dispatch, onCommandRejected],
  );

  const onNodesChange = useCallback<OnNodesChange<SchemaFlowNode>>(
    (changes) =>
      handleNodeChanges(changes.toArray(), {
        ...deps,
        getSchema: () => schema,
        getSelection: () => selection,
        select,
        setDragged,
      }),
    [deps, schema, selection, select],
  );

  // React Flow would remove the nodes itself; the editor owns the schema, so it is told instead.
  const onBeforeDelete = useCallback<OnBeforeDelete<SchemaFlowNode>>(
    async ({ nodes: doomed, edges }) => {
      handleDelete(
        { nodes: doomed.map((node) => node.id), edges: edges.map((edge) => edge.id) },
        deps,
      );
      return false;
    },
    [deps],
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
        toFlowPosition: screenToFlowPosition,
        newId: () => newId('n'),
      }),
    [deps, screenToFlowPosition],
  );

  return (
    <ReactFlow
      data-testid="canvas"
      aria-label={t('editor.canvas.label')}
      nodes={nodes}
      nodeTypes={NODE_TYPES}
      onNodesChange={onNodesChange}
      onBeforeDelete={onBeforeDelete}
      deleteKeyCode={DELETE_KEYS}
      onDragOver={onDragOver}
      onDrop={onDrop}
      snapToGrid
      snapGrid={SNAP_GRID}
      nodesConnectable={false}
      fitView
      fitViewOptions={FIT_VIEW_OPTIONS}
    >
      <Background
        variant={BackgroundVariant.Dots}
        gap={DOT_GAP}
        color="var(--color-grid)"
        bgColor="var(--color-canvas)"
      />
    </ReactFlow>
  );
}
