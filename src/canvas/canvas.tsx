import '@xyflow/react/dist/style.css';
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  ReactFlow,
  useNodesInitialized,
  useViewportStore,
  type EdgeTypes,
  type NodeTypes,
} from '@xyflow/react';
import { useEffect, useRef, type RefObject } from 'react';
import { useTranslation } from '../i18n';
import type { ModelError } from '../model/ops';
import { CanvasProvider, useHasCanvasProvider, type Viewport } from './canvas-api';
import { releaseLaneCache } from './edge-lanes';
import { FlowEdge } from './flow-edge';
import { FLOW_EDGE_TYPE, LOOP_EDGE_TYPE } from './flow-edges';
import { FLOW_NODE_TYPE } from './flow-nodes';
import {
  DOT_GAP,
  DOT_RADIUS,
  DOTS_MIN_ZOOM,
  EDGE_STROKE_SELECTED,
  FIT_VIEW_MAX_ZOOM,
  SNAP_STEP,
  ZOOM_MAX,
  ZOOM_MIN,
} from './metrics';
import { PanHint, usePanHint } from './pan-hint';
import { SchemaNode } from './schema-node';
import { SelfLoopEdge } from './self-loop-edge';
import { useLatest, useSheetController } from './sheet-controller';
import { SheetContextProvider } from './sheet-context';

const NODE_TYPES: NodeTypes = { [FLOW_NODE_TYPE]: SchemaNode };
const EDGE_TYPES: EdgeTypes = { [FLOW_EDGE_TYPE]: FlowEdge, [LOOP_EDGE_TYPE]: SelfLoopEdge };
const SNAP_GRID: [number, number] = [SNAP_STEP, SNAP_STEP];
const DELETE_KEYS = ['Delete', 'Backspace'];
// Shift adds to the selection like Cmd/Ctrl does; it is also the key of the box, which needs a drag
const MULTI_SELECT_KEYS = ['Meta', 'Control', 'Shift'];
const FIT_VIEW_OPTIONS = { maxZoom: FIT_VIEW_MAX_ZOOM };
const PRO_OPTIONS = { hideAttribution: true };
// In forced colours the system leaves the SVG colours of the sheet alone, so the tokens they are
// read from turn into system colours, on the sheet only. The selection box has only a faint fill
// there, so it gets an outline (the CSS reset wins over a border). `\_` keeps Tailwind from reading
// the underscores of the class name as spaces.
const FORCED_COLORS = [
  'forced-colors:[--color-canvas:Canvas]',
  'forced-colors:[--color-grid:GrayText]',
  'forced-colors:[--color-edge:CanvasText]',
  'forced-colors:[--color-accent:Highlight]',
  'forced-colors:[--color-node:Canvas]',
  String.raw`forced-colors:[&_.react-flow\_\_selection]:outline-1`,
  String.raw`forced-colors:[&_.react-flow\_\_selection]:outline-[Highlight]`,
].join(' ');
// How long the view must hold still before the sheet counts as placed.
const SETTLED_QUIET_MS = 64;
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
  /**
   * Called once, when the nodes are in place and the fit of the view to them has stopped moving: the
   * sheet is ready to be drawn into a picture. Not called when the sheet never gets there.
   */
  onSettled?: () => void;
  /**
   * An element that lies over the sheet (the stamp). A node dropped from the palette is put where
   * it is neither under that element nor partly outside the sheet.
   */
  keepClearOf?: RefObject<Element | null>;
  /** The view the sheet opens with; with it the view is not fitted to the nodes. */
  initialViewport?: Viewport;
}

/**
 * The view of the sheet as `data-canvas-viewport="x,y,zoom"` on an element of its own, so that
 * whoever draws the sheet off screen can tell when it has been placed and stopped moving.
 */
function ViewportMark() {
  const [x, y, zoom] = useViewportStore((state) => state.transform);

  return <span hidden data-canvas-viewport={`${x},${y},${zoom}`} />;
}

/**
 * Says `onSettled` once the view has held still for `SETTLED_QUIET_MS`. App nodes come with
 * `measured` set (flow-nodes.ts), so `useNodesInitialized()` is true from the first render: in
 * practice the signal comes that long after mount. The wait stays as a safety net for nodes
 * without `measured`.
 */
function SettledSignal({ empty, onSettled }: { empty: boolean; onSettled: () => void }) {
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  const initialized = useNodesInitialized();
  const latest = useLatest(onSettled);
  const said = useRef(false);
  // an empty sheet has no fit to wait for
  const ready = empty || initialized;

  useEffect(() => {
    if (!ready || said.current) {
      return;
    }

    const timer = setTimeout(() => {
      said.current = true;
      latest.current();
    }, SETTLED_QUIET_MS);

    return () => clearTimeout(timer);
  }, [ready, x, y, zoom, latest]);

  return null;
}

/** The dots are left out where they would crowd: below `DOTS_MIN_ZOOM` they are a haze under the nodes. */
function SheetBackground() {
  const dotted = useViewportStore((state) => state.transform[2] >= DOTS_MIN_ZOOM);

  if (!dotted) {
    return null;
  }

  return (
    <Background
      variant={BackgroundVariant.Dots}
      gap={DOT_GAP}
      size={DOT_RADIUS * 2}
      color="var(--color-grid)"
      bgColor="var(--color-canvas)"
    />
  );
}

function logRejected(error: ModelError): void {
  console.error(error);
}

/** The sheet: draws the nodes and edges of the editor's schema and turns gestures into editor commands. */
export function Canvas(props: CanvasProps) {
  const hasProvider = useHasCanvasProvider();

  if (hasProvider) {
    return <Sheet {...props} />;
  }

  return (
    <CanvasProvider>
      <Sheet {...props} />
    </CanvasProvider>
  );
}

function Sheet({
  onCommandRejected = logRejected,
  handles = true,
  onSettled,
  keepClearOf,
  initialViewport,
}: CanvasProps) {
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
  } = useSheetController(onCommandRejected, keepClearOf, initialViewport);
  const panHint = usePanHint();

  useEffect(() => releaseLaneCache, []);

  return (
    <SheetContextProvider handles={handles} sendWaypoints={sendWaypoints} labelLayer={labelLayer}>
      <ReactFlow
        data-testid="canvas"
        // a picture of the sheet keeps the colours of the theme
        className={handles ? FORCED_COLORS : undefined}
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
        fitView={fitOnOpen}
        fitViewOptions={FIT_VIEW_OPTIONS}
      >
        <SheetBackground />
        {panHint.visible && <PanHint />}
        <ViewportMark />
        {onSettled && <SettledSignal empty={nodes.length === 0} onSettled={onSettled} />}
      </ReactFlow>
    </SheetContextProvider>
  );
}
