import { useReactFlow } from '@xyflow/react';
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { ID_PREFIX, newId } from '../model';
import { useTranslation } from '../i18n';
import type { PathPoint } from './edge-path';
import { HANDLE_SIZE } from './metrics';
import { focusAfterRemoval } from './sheet-controller';
import type { WaypointCommandSender } from './sheet-context';
import { movedWaypoint, nudgedWaypoint, snapPoint, withoutWaypoint } from './waypoint-edit';

interface Drag {
  pointerId: number;
  gesture: string;
  index: number;
  /** The bends as they were when the pointer went down: every move is made from them, not from the last move. */
  start: readonly PathPoint[];
  /** Whether the pointer has moved since it went down: only then is the line drawn plain (`onMoving`). */
  moving: boolean;
  /** Where the pointer was in the last event of the drag, in client px. */
  x: number;
  y: number;
}

/**
 * What a drag asks of the sheet, from the press on a handle until no button but the left one is down.
 *
 * The other buttons are not the sheet's meanwhile: the middle one does not pan it, the secondary one
 * opens no menu, and a press made during the drag does nothing until it is up, which can be after the
 * drag (Windows opens its menu at that release).
 *
 * The pointer events that go past the handle are given to `stray`. Chromium drops the pointer capture
 * when another button is released, and no `setPointerCapture` takes it again before the next press:
 * from then on the events go to what is under the pointer.
 *
 * Heard on the sheet's own element in the capture phase: d3-zoom listens for `mousedown` inside it, and
 * React, on the root, comes too late. A first press of this pointer takes the listeners off at once.
 */
function watchSheet(
  sheet: Element,
  handle: Element,
  { pointerId, buttons }: { pointerId: number; buttons: number },
  stray: (event: globalThis.PointerEvent) => void,
) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const remove = () => listeners.abort();
  let held = buttons;
  let changed = 0;
  let over = false;
  const removeWhenFree = () => {
    if (!over || (held & ~1) !== 0) return;
    // the menu of a release of the secondary button comes after its events, in the same task
    if (changed === 2) setTimeout(remove);
    else remove();
  };
  const onPointer = (event: Event) => {
    const pointer = event as globalThis.PointerEvent;
    if (pointer.pointerId !== pointerId) return;
    // a first press: every button from before is up, however its release was lost
    if (pointer.type === 'pointerdown') {
      remove();
      stray(pointer);
      return;
    }
    held = pointer.buttons;
    changed = pointer.button;
    if (!handle.contains(pointer.target as Node)) stray(pointer);
    removeWhenFree();
  };
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'])
    sheet.addEventListener(type, onPointer, options);
  sheet.addEventListener(
    'mousedown',
    (event) => {
      if ((event as globalThis.MouseEvent).button === 0) return;
      event.preventDefault();
      event.stopPropagation();
    },
    options,
  );
  sheet.addEventListener('contextmenu', (event) => event.preventDefault(), options);
  return {
    remove,
    /** The drag is over: the buttons that are still down stay held until they are up. */
    end() {
      over = true;
      // a sheet that is gone has nothing left to be kept from
      if (sheet.isConnected) removeWhenFree();
      else remove();
    },
  };
}

export interface WaypointHandlesProps {
  edgeId: string;
  waypoints: readonly PathPoint[];
  send: WaypointCommandSender;
  /** Told when a drag starts to move a bend and when it ends: the line is not looked for round the nodes meanwhile. */
  onMoving: (moving: boolean) => void;
}

/**
 * The handles of the bends of the selected edge, drawn in the edge's own SVG so that Tab reaches them
 * right after the edge. Each stands at its point of the layout. A drag moves one of them to the
 * pointer, snapped to the grid, and is one history entry (one `gesture`); the arrow keys move the
 * focused one a grid step (Shift: `WAYPOINT_LARGE_STEP`), Delete / Backspace or a double click remove
 * it. The line is made again from the new points by `orthogonalPath` (flow-edge.tsx), so it stays
 * right-angled. The `nokey` class keeps React Flow from reading Delete on a handle as "delete the
 * selected edge".
 *
 * Every move of a drag goes to the store at once and nothing waits for the pointerup, so a drag that is
 * cut off (the window is closed, the screen is left) has already left its last position in the document,
 * where the final save finds it. The drag listens on the handle (the pointer is captured there) and, for
 * what goes past it, on the sheet (`watchSheet`). It lasts while the left button is down, whatever the
 * other buttons do: it ends at the first pointer event without it, at pointercancel, when the handle
 * goes away, or when a lost capture cannot be taken again.
 */
export function WaypointHandles({ edgeId, waypoints, send, onMoving }: WaypointHandlesProps) {
  const { t } = useTranslation();
  const { screenToFlowPosition } = useReactFlow();
  const drag = useRef<Drag | null>(null);
  const sheetWatch = useRef<ReturnType<typeof watchSheet> | null>(null);

  // handles that go away in the middle of a drag (the edge is no longer selected) end it
  useEffect(() => {
    const current = drag;
    return () => {
      if (current.current?.moving) onMoving(false);
    };
  }, [onMoving]);
  useEffect(() => {
    const current = drag;
    const watch = sheetWatch;
    return () => {
      current.current = null;
      watch.current?.end();
    };
  }, []);

  const endDrag = () => {
    if (drag.current?.moving) onMoving(false);
    drag.current = null;
    sheetWatch.current?.end();
  };

  const at = (event: { clientX: number; clientY: number }) =>
    snapPoint(screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }));
  const set = (next: readonly PathPoint[], gesture?: string) =>
    send(
      { type: 'setEdgeWaypoints', id: edgeId, waypoints: next },
      gesture === undefined ? undefined : { gesture },
    );

  const remove = (index: number, element: Element) => {
    focusAfterRemoval(element, index, waypoints.length);
    set(withoutWaypoint(waypoints, index));
  };

  const onPointerDown = (event: PointerEvent<SVGGElement>, index: number) => {
    if (event.button !== 0) return;
    drag.current = {
      pointerId: event.pointerId,
      gesture: newId(ID_PREFIX.gesture),
      index,
      start: waypoints,
      moving: false,
      x: event.clientX,
      y: event.clientY,
    };
    const handle = event.currentTarget;
    const sheet = handle.closest('.react-flow');
    sheetWatch.current?.remove();
    // a finger has no other buttons, and its long press stays what it is
    sheetWatch.current =
      sheet === null || event.pointerType === 'touch'
        ? null
        : watchSheet(sheet, handle, event, (stray) => {
            // the bend of the handle can be gone while the other handles stay
            if (stray.type === 'pointermove' && handle.isConnected) onPointerMove(stray);
            else onPointerEnd(stray);
          });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // jsdom has no pointer capture; a pointer that is not captured still reports its moves to the handle under it
    }
  };

  const onPointerMove = (event: {
    pointerId: number;
    buttons: number;
    clientX: number;
    clientY: number;
  }) => {
    const current = drag.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    // The left button is up: released while another one is held (that is a move, not a pointerup), or
    // the release was lost (outside the window, over a dialog that came up in the middle of the drag).
    if ((event.buttons & 1) === 0) {
      endDrag();
      return;
    }
    // another button going down or up is a move too, with the pointer where it was
    if (event.clientX === current.x && event.clientY === current.y) return;
    current.x = event.clientX;
    current.y = event.clientY;
    if (!current.moving) {
      current.moving = true;
      onMoving(true);
    }
    set(movedWaypoint(current.start, current.index, at(event)), current.gesture);
  };

  const onPointerEnd = (event: { pointerId: number }) => {
    if (drag.current?.pointerId === event.pointerId) endDrag();
  };

  // Chromium drops the capture when another button is released, with the left one still down
  const onLostPointerCapture = (event: PointerEvent<SVGGElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
      // with no button down it is not taken, and nothing is thrown
      if (event.currentTarget.hasPointerCapture(event.pointerId)) return;
    } catch {
      // the pointer is gone
    }
    endDrag();
  };

  const onKeyDown = (event: KeyboardEvent<SVGGElement>, index: number) => {
    const point = waypoints[index];
    if (point === undefined) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      remove(index, event.currentTarget);
      return;
    }
    const moved = nudgedWaypoint(point, event.key, event.shiftKey);
    if (moved === null) return;
    event.preventDefault();
    event.stopPropagation();
    set(movedWaypoint(waypoints, index, moved));
  };

  const onDoubleClick = (event: MouseEvent<SVGGElement>, index: number) => {
    event.stopPropagation();
    remove(index, event.currentTarget);
  };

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
          onPointerDown={(event) => onPointerDown(event, index)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onLostPointerCapture={onLostPointerCapture}
          onKeyDown={(event) => onKeyDown(event, index)}
          onDoubleClick={(event) => onDoubleClick(event, index)}
          // a click on the handle is not a click on the edge: with the multi-select key it would take the edge off the selection
          onClick={(event) => event.stopPropagation()}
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
