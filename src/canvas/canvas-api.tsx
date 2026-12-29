import { ReactFlowProvider, useReactFlow, useViewportStore } from '@xyflow/react';
import { createContext, useContext, useMemo } from 'react';
import type { CanvasApi, CanvasProviderProps } from '../common/types/canvas/canvas-api';
import { FIT_VIEW_MAX_ZOOM, ZOOM_MAX, ZOOM_MIN } from './metrics';

// d3 clamps to the extent exactly; the margin is for a zoom that went through arithmetic
const ZOOM_EPSILON = 1e-6;
const PERCENT_PER_UNIT = 100;

const CanvasContext = createContext(false);

/** Shares the sheet's viewport with components outside it (the status bar shows the zoom). */
export function CanvasProvider({ children }: CanvasProviderProps) {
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
      zoomPercent: Math.round(zoom * PERCENT_PER_UNIT),
      canZoomIn: zoom < ZOOM_MAX - ZOOM_EPSILON,
      canZoomOut: zoom > ZOOM_MIN + ZOOM_EPSILON,
      zoomIn: () => {
        void flow.zoomIn();
      },
      zoomOut: () => {
        void flow.zoomOut();
      },
      zoomReset: () => {
        void flow.zoomTo(1);
      },
      fitView: () => {
        void flow.fitView({ maxZoom: FIT_VIEW_MAX_ZOOM });
      },
      screenToSheet: (point) => flow.screenToFlowPosition(point),
      getViewport: () => flow.getViewport(),
    }),
    [zoom, flow],
  );
}
