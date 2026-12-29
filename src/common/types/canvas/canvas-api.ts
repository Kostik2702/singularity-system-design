import type { ReactNode } from 'react';
import type { Point } from './point';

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

export interface CanvasProviderProps {
  children: ReactNode;
}
