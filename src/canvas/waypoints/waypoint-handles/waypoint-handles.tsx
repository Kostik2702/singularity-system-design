import type { MouseEvent } from 'react';
import type { WaypointHandlesProps } from '@/common/types/canvas/waypoints/waypoint-handles';
import { useTranslation } from '@/i18n';
import { HANDLE_SIZE } from '@/canvas/metrics';
import {
  handleLostCapture,
  handlePointerDown,
  handlePointerEnd,
  handlePointerMove,
} from './drag-handlers';
import { handleDoubleClick, handleKeyDown } from './key-handlers';
import { useBendDrag } from './use-bend-drag';

/**
 * In the edge's own SVG, so that Tab reaches the handles right after the edge. Every move of a drag goes to
 * the store at once, so a drag that is cut off has left its last position in the document.
 * See docs/code/canvas-lines.md.
 */
export function WaypointHandles(props: WaypointHandlesProps) {
  const { edgeId, waypoints } = props;
  const { t } = useTranslation();
  const context = useBendDrag(props);

  return (
    <>
      {waypoints.map((point, index) => (
        <g
          // By position: the handle that is dragged or focused stays the same element
          key={index}
          data-testid="canvas-waypoint"
          data-edge-id={edgeId}
          data-waypoint-index={index}
          role="button"
          tabIndex={0}
          aria-label={t('editor.canvas.waypoint', { index: index + 1, count: waypoints.length })}
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Delete"
          className="nopan nodrag nokey group cursor-move outline-none"
          style={{ pointerEvents: 'all' }}
          transform={`translate(${point.x} ${point.y})`}
          onPointerDown={(event) => handlePointerDown(context, event, index)}
          onPointerMove={(event) => handlePointerMove(context, event)}
          onPointerUp={(event) => handlePointerEnd(context, event)}
          onPointerCancel={(event) => handlePointerEnd(context, event)}
          onLostPointerCapture={(event) => handleLostCapture(context, event)}
          onKeyDown={(event) => handleKeyDown(context, event, index)}
          onDoubleClick={(event) => handleDoubleClick(context, event, index)}
          // A click on the handle is not a click on the edge: with the multi-select key it would take the edge off the
          // selection
          onClick={handleClick}
        >
          <circle r={HANDLE_SIZE} fill="transparent" />
          <circle
            r={HANDLE_SIZE / 2}
            className="fill-node stroke-accent stroke-2 group-focus-visible:fill-accent"
          />
        </g>
      ))}
    </>
  );
}

function handleClick(event: MouseEvent) {
  event.stopPropagation();
}
