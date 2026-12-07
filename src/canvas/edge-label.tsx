import { EdgeLabelRenderer } from '@xyflow/react';
import { createContext, useContext } from 'react';
import { EDGE_LABEL_PADDING, EDGE_LABEL_RADIUS } from './metrics';

export interface EdgeLabelProps {
  edgeId: string;
  /** The name written on the line. */
  text: string;
  /** The middle of the name, in the coordinates of the sheet. */
  x: number;
  y: number;
  /** The colour of the frame. */
  color: string;
}

/**
 * The z-index of the layer of names (`labelLayer`), which the sheet works out from the selection. It
 * goes to the names through the context, past the edges: a name is the only one to read it, so when
 * the layer moves only the names are drawn again, not the edges that carry them.
 */
export const LabelLayerContext = createContext(0);

/**
 * The name of an edge. React Flow draws every edge in an SVG of its own, so a name inside the edge
 * is covered by the line of any edge drawn after it or raised over it. Here it goes to the layer of
 * names, which lies over all the lines. A click on it bubbles through the edge component to the edge
 * (React events follow the component tree, not the DOM), so it selects the edge as a click on the
 * line does. Assistive technology reads the name from the `aria-label` of the edge, so the name here
 * is hidden from it, not read twice.
 */
export function EdgeLabel({ edgeId, text, x, y, color }: EdgeLabelProps) {
  const layer = useContext(LabelLayerContext);
  if (text === '') return null;
  return (
    <EdgeLabelRenderer>
      <div
        data-testid="canvas-edge-label"
        data-edge-id={edgeId}
        aria-hidden="true"
        className="pointer-events-auto absolute w-max cursor-pointer border border-solid bg-canvas font-sans text-caption whitespace-nowrap text-text select-none"
        style={{
          transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
          zIndex: layer,
          borderColor: color,
          borderRadius: EDGE_LABEL_RADIUS,
          padding: `${EDGE_LABEL_PADDING[1]}px ${EDGE_LABEL_PADDING[0]}px`,
        }}
      >
        {text}
      </div>
    </EdgeLabelRenderer>
  );
}
