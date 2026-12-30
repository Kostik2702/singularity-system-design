import { EdgeLabelRenderer } from '@xyflow/react';
import { useContext, useLayoutEffect, useRef } from 'react';
import type { EdgeLabelProps } from '@/common/types/canvas/edge/edge-label';
import { EDGE_LABEL_MAX_WIDTH, EDGE_LABEL_PADDING, EDGE_LABEL_RADIUS } from '@/canvas/metrics';
import { LabelLayerContext } from '@/canvas/sheet-context';

/**
 * React Flow draws each edge in its own SVG, so a later line would cover a name drawn inside an edge.
 * See docs/code/canvas-lines.md.
 */
export function EdgeLabel({
  edgeId,
  text,
  x,
  y,
  color,
  onSize,
  shouldWatch = true,
  onDoubleClick,
}: EdgeLabelProps) {
  const layer = useContext(LabelLayerContext);
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = box.current;

    if (element === null || onSize === undefined) {
      return;
    }

    // The layout size, which the zoom of the sheet does not change
    const measure = () => onSize(element.offsetWidth, element.offsetHeight);

    measure();

    if (!shouldWatch || typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(measure);

    observer.observe(element);

    return () => observer.disconnect();
  }, [text, onSize, shouldWatch]);

  if (text === '') {
    return null;
  }

  return (
    <EdgeLabelRenderer>
      <div
        ref={box}
        data-testid="canvas-edge-label"
        data-edge-id={edgeId}
        aria-hidden="true"
        title={text}
        onDoubleClick={onDoubleClick}
        className="pointer-events-auto absolute w-max cursor-pointer border border-solid bg-canvas font-sans text-caption wrap-anywhere text-text select-none"
        style={{
          transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
          zIndex: layer,
          borderColor: color,
          borderRadius: EDGE_LABEL_RADIUS,
          maxWidth: EDGE_LABEL_MAX_WIDTH,
          padding: `${EDGE_LABEL_PADDING[1]}px ${EDGE_LABEL_PADDING[0]}px`,
        }}
      >
        {text}
      </div>
    </EdgeLabelRenderer>
  );
}
