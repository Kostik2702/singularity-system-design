import { ReactFlowProvider, useReactFlow, useViewportStore } from '@xyflow/react';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Point } from './flow-nodes';
import { FIT_VIEW_MAX_ZOOM } from './metrics';

export interface CanvasApi {
  /** Current zoom, 100 = 1:1. */
  zoomPercent: number;
  zoomIn: () => void;
  zoomOut: () => void;
  fitView: () => void;
  /**
   * A point of the screen (client coordinates) as a point of the sheet. The result is snapped to
   * the grid, like a node the sheet moves itself.
   */
  screenToSheet: (point: Point) => Point;
}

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
      zoomIn: () => void flow.zoomIn(),
      zoomOut: () => void flow.zoomOut(),
      fitView: () => void flow.fitView({ maxZoom: FIT_VIEW_MAX_ZOOM }),
      screenToSheet: (point) => flow.screenToFlowPosition(point),
    }),
    [zoom, flow],
  );
}
