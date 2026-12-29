import { EdgeLabelRenderer } from '@xyflow/react';
import { useContext, useLayoutEffect, useRef } from 'react';
import type { EdgeLabelProps } from '../common/types/canvas/edge-label';
import { EDGE_LABEL_MAX_WIDTH, EDGE_LABEL_PADDING, EDGE_LABEL_RADIUS } from './metrics';
import { LabelLayerContext } from './sheet-context';

/**
 * The name of an edge. React Flow draws every edge in an SVG of its own, so a name inside the edge
 * is covered by the line of any edge drawn after it or raised over it. Here it goes to the layer of
 * names, which lies over all the lines. A click on it bubbles through the edge component to the edge
 * (React events follow the component tree, not the DOM), so it selects the edge as a click on the
 * line does. Assistive technology reads the name from the `aria-label` of the edge, so the name here
 * is hidden from it, not read twice.
 */
export function EdgeLabel({
  edgeId,
  text,
  x,
  y,
  color,
  onSize,
  watch = true,
  onDoubleClick,
}: EdgeLabelProps) {
  const layer = useContext(LabelLayerContext);
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = box.current;

    if (el === null || onSize === undefined) {
      return;
    }

    // the layout size, which the zoom of the sheet does not change
    const measure = () => onSize(el.offsetWidth, el.offsetHeight);

    measure();

    if (!watch || typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(measure);

    observer.observe(el);

    return () => observer.disconnect();
  }, [text, onSize, watch]);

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
