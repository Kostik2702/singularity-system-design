import { useViewportStore } from '@xyflow/react';

/** Puts the viewport into the DOM, so that whoever draws the sheet off screen can tell when it has stopped moving. */
export function ViewportMark() {
  const [x, y, zoom] = useViewportStore((state) => state.transform);

  return <span hidden data-canvas-viewport={`${x},${y},${zoom}`} />;
}
