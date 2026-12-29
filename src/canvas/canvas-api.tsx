import { ReactFlowProvider, useReactFlow, useViewportStore } from '@xyflow/react';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Point } from './geometry';
import { FIT_VIEW_MAX_ZOOM, ZOOM_MAX, ZOOM_MIN } from './metrics';

/** The view of the sheet: the shift of its origin on the screen and the zoom. */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasApi {
  /** Current zoom, 100 = 1:1. */
  zoomPercent: number;
  /** False at the end of the range: the button of that direction has nothing to do. */
  canZoomIn: boolean;
  canZoomOut: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  /** Back to 100%. */
  zoomReset: () => void;
  fitView: () => void;
  /**
   * A point of the screen (client coordinates) as a point of the sheet. The result is snapped to
   * the grid, like a node the sheet moves itself.
   */
  screenToSheet: (point: Point) => Point;
  /** The view as it is now, to give back to `<Canvas initialViewport>` when the sheet comes back. */
  getViewport: () => Viewport;
}

// d3 clamps to the extent exactly; the margin is for a zoom that went through arithmetic
const ZOOM_EPSILON = 1e-6;

const CanvasContext = createContext(false);

/** Shares the sheet's viewport with components outside it (the status bar shows the zoom). */
export function CanvasProvider({ children }: { children: ReactNode }) {
  return (
    <CanvasContext.Provider value={true}>
      <ReactFlowProvider>{children}</ReactFlowProvider>
    </CanvasContext.Provider>
  );
}

/** True when a <CanvasProvider> is above; <Canvas> uses it to decide whether to bring its own. */
export function useHasCanvasProvider(): boolean {
  return useContext(CanvasContext);
}

/** Must be called below a <CanvasProvider>. */
export function useCanvasApi(): CanvasApi {
  const zoom = useViewportStore((state) => state.transform[2]);
  const flow = useReactFlow();

  return useMemo(
    () => ({
      zoomPercent: Math.round(zoom * 100),
      canZoomIn: zoom < ZOOM_MAX - ZOOM_EPSILON,
      canZoomOut: zoom > ZOOM_MIN + ZOOM_EPSILON,
      zoomIn: () => void flow.zoomIn(),
      zoomOut: () => void flow.zoomOut(),
      zoomReset: () => void flow.zoomTo(1),
      fitView: () => void flow.fitView({ maxZoom: FIT_VIEW_MAX_ZOOM }),
      screenToSheet: (point) => flow.screenToFlowPosition(point),
      getViewport: () => flow.getViewport(),
    }),
    [zoom, flow],
  );
}
