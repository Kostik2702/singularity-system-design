import '@xyflow/react/dist/style.css';
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  ReactFlow,
  useViewportStore,
  type EdgeTypes,
  type NodeTypes,
} from '@xyflow/react';
import { useTranslation } from '../i18n';
import type { ModelError } from '../model/ops';
import { CanvasProvider, useHasCanvasProvider } from './canvas-api';
import { FlowEdge } from './flow-edge';
import { FLOW_EDGE_TYPE, LOOP_EDGE_TYPE } from './flow-edges';
import { FLOW_NODE_TYPE } from './flow-nodes';
import { DOT_GAP, DOT_RADIUS, EDGE_STROKE_SELECTED, FIT_VIEW_MAX_ZOOM, SNAP_STEP } from './metrics';
import { SchemaNode } from './schema-node';
import { SelfLoopEdge } from './self-loop-edge';
import { useSheetController } from './sheet-controller';
import { SheetContextProvider } from './sheet-context';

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

function Sheet({ onCommandRejected = logRejected, handles = true }: CanvasProps) {
  const { t } = useTranslation();
  const {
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
  } = useSheetController(onCommandRejected);

  return (
    <SheetContextProvider handles={handles} sendWaypoints={sendWaypoints} labelLayer={labelLayer}>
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
    </SheetContextProvider>
  );
}
