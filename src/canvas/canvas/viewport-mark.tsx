import { useViewportStore } from '@xyflow/react';

/**
 * The view of the sheet as `data-canvas-viewport="x,y,zoom"` on an element of its own, so that
 * whoever draws the sheet off screen can tell when it has been placed and stopped moving.
 */
export function ViewportMark() {
  const [x, y, zoom] = useViewportStore((state) => state.transform);

  return <span hidden data-canvas-viewport={`${x},${y},${zoom}`} />;
}
