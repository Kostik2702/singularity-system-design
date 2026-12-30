import {
  ConnectionLineType,
  ConnectionMode,
  ReactFlow,
  type EdgeTypes,
  type NodeTypes,
} from '@xyflow/react';
import { useEffect } from 'react';
import type { CanvasProps } from '@/common/types/canvas/canvas';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import { useTranslation } from '@/i18n';
import type { ModelError } from '@/model/ops';
import { releaseLaneCache } from '@/canvas/edge-path/edge-lanes';
import { FlowEdge } from '@/canvas/edge/flow-edge';
import { FLOW_EDGE_TYPE, LOOP_EDGE_TYPE } from '@/canvas/flow-conversion/flow-edges';
import { FLOW_NODE_TYPE } from '@/canvas/flow-conversion/flow-nodes';
import {
  EDGE_STROKE_SELECTED,
  FIT_VIEW_MAX_ZOOM,
  SNAP_STEP,
  ZOOM_MAX,
  ZOOM_MIN,
} from '@/canvas/metrics';
import { PanHint, usePanHint } from '@/canvas/pan-hint';
import { SchemaNode } from '@/canvas/node/schema-node';
import { SelfLoopEdge } from '@/canvas/edge/self-loop-edge';
import { useSheetController } from '@/canvas/sheet-controller';
import { SheetContextProvider } from '@/canvas/sheet-context';
import { SettledSignal } from './settled-signal';
import { SheetBackground } from './sheet-background';
import { ViewportMark } from './viewport-mark';

const NODE_TYPES: NodeTypes = { [FLOW_NODE_TYPE]: SchemaNode };
const EDGE_TYPES: EdgeTypes = { [FLOW_EDGE_TYPE]: FlowEdge, [LOOP_EDGE_TYPE]: SelfLoopEdge };
const SNAP_GRID: [number, number] = [SNAP_STEP, SNAP_STEP];
const DELETE_KEYS = [KEYBOARD_KEY.delete, KEYBOARD_KEY.backspace];
// Shift adds to the selection like Cmd/Ctrl does; it is also the key of the box, which needs a drag
const MULTI_SELECT_KEYS = ['Meta', 'Control', 'Shift'];
const FIT_VIEW_OPTIONS = { maxZoom: FIT_VIEW_MAX_ZOOM };
const PRO_OPTIONS = { hideAttribution: true };
// Forced colours leave the SVG colours of the sheet alone, so the tokens they come from turn into system
// colours, on the sheet only. The selection box has only a faint fill there: it gets an outline (the CSS
// reset wins over a border). `\_` keeps Tailwind from reading the underscores of the class name as spaces.
const FORCED_COLORS = [
  'forced-colors:[--color-canvas:Canvas]',
  'forced-colors:[--color-grid:GrayText]',
  'forced-colors:[--color-edge:CanvasText]',
  'forced-colors:[--color-accent:Highlight]',
  'forced-colors:[--color-node:Canvas]',
  String.raw`forced-colors:[&_.react-flow\_\_selection]:outline-1`,
  String.raw`forced-colors:[&_.react-flow\_\_selection]:outline-[Highlight]`,
].join(' ');
const CONNECTION_LINE_STYLE = { stroke: 'var(--color-accent)', strokeWidth: EDGE_STROKE_SELECTED };

function logRejected(error: ModelError): void {
  console.error(error);
}

export function Sheet({
  onCommandRejected = logRejected,
  shouldShowHandles = true,
  onSettled,
  keepClearOf,
  initialViewport,
}: CanvasProps) {
  const { t } = useTranslation();
  const {
    shouldFitOnOpen,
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
  } = useSheetController(onCommandRejected, keepClearOf, initialViewport);
  const panHint = usePanHint();

  useEffect(() => releaseLaneCache, []);

  return (
    <SheetContextProvider
      shouldShowHandles={shouldShowHandles}
      sendWaypoints={sendWaypoints}
      labelLayer={labelLayer}
    >
      <ReactFlow
        data-testid="canvas"
        // A picture of the sheet keeps the colours of the theme
        className={shouldShowHandles ? FORCED_COLORS : undefined}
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
        zoomOnDoubleClick={false}
        minZoom={ZOOM_MIN}
        maxZoom={ZOOM_MAX}
        multiSelectionKeyCode={MULTI_SELECT_KEYS}
        onMove={panHint.onMove}
        onSelectionStart={panHint.onBoxSelect}
        snapGrid={SNAP_GRID}
        defaultViewport={initialViewport}
        fitView={shouldFitOnOpen}
        fitViewOptions={FIT_VIEW_OPTIONS}
      >
        <SheetBackground />
        {panHint.isVisible && <PanHint />}
        <ViewportMark />
        {onSettled && <SettledSignal isEmpty={nodes.length === 0} onSettled={onSettled} />}
      </ReactFlow>
    </SheetContextProvider>
  );
}
