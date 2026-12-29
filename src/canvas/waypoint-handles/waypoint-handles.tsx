import type { MouseEvent } from 'react';
import type { WaypointHandlesProps } from '../../common/types/canvas/waypoint-handles';
import { useTranslation } from '../../i18n';
import { HANDLE_SIZE } from '../metrics';
import {
  handleLostCapture,
  handlePointerDown,
  handlePointerEnd,
  handlePointerMove,
} from './drag-handlers';
import { handleDoubleClick, handleKeyDown } from './key-handlers';
import { useBendDrag } from './use-bend-drag';

/**
 * The handles of the bends of the selected edge, drawn in the edge's own SVG so that Tab reaches them
 * right after the edge. Each stands at its point of the layout. A drag moves one of them to the
 * pointer, snapped to the grid, and is one history entry (one `gesture`); the arrow keys move the
 * focused one a grid step (Shift: `WAYPOINT_LARGE_STEP`; presses in a row are one history entry,
 * `arrowBend`), Delete / Backspace or a double click remove it. The line is made again from the new
 * points by `orthogonalPath` (flow-edge/use-edge-path.ts), so it stays right-angled. The `nokey` class keeps React
 * Flow from reading Delete on a handle as "delete the selected edge".
 *
 * Every move of a drag goes to the store at once and nothing waits for the pointerup, so a drag that is
 * cut off (the window is closed, the screen is left) has already left its last position in the document,
 * where the final save finds it. The drag listens on the handle (the pointer is captured there) and, for
 * what goes past it, on the sheet (`watchSheet`). It lasts while the left button is down, whatever the
 * other buttons do: it ends at the first pointer event without it, at pointercancel, when the handle
 * goes away, or when a lost capture cannot be taken again. It also ends, at once and for good, when
 * anyone else changes the bends (a key, undo, the inspector), and at a press of another pointer on a
 * handle. A press on the sheet ends the drag of a mouse or a pen, if a mouse or a pen makes it; the drag
 * of a finger is not ended by a mouse press on the sheet, which is not listened to for a finger.
 */
export function WaypointHandles(props: WaypointHandlesProps) {
  const { edgeId, waypoints } = props;
  const { t } = useTranslation();
  const context = useBendDrag(props);

  return (
    <>
      {waypoints.map((point, index) => (
        <g
          // by position: the handle that is dragged or focused stays the same element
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
          // a click on the handle is not a click on the edge: with the multi-select key it would take the edge off the selection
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
