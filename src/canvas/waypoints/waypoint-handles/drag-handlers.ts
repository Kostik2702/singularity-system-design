import type { PointerEvent } from 'react';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import { DOM_SELECTOR } from '@/common/constants/shared/dom-selector';
import { POINTER_TYPE } from '@/common/constants/shared/pointer-type';
import type { Point } from '@/common/types/canvas/point';
import type {
  BendDragContext,
  DragPointer,
  SheetWatch,
  WaypointDrag,
} from '@/common/types/canvas/waypoints/waypoint-handles';
import { ID_PREFIX, newId, hasSamePoints } from '@/model';
import { holdBendDrag } from '@/canvas/waypoints/bend-drag';
import { clampPoint } from '@/canvas/sheet-limit';
import { movedWaypoint, snapPoint } from '@/canvas/waypoints/waypoint-edit';
import { sendBends } from './bend-commands';
import { watchSheet } from './watch-sheet';

export function endDrag({ drag, sheetWatch, onMoving }: BendDragContext): void {
  if (drag.current?.isMoving) {
    holdBendDrag(false);
    onMoving(false);
  }

  drag.current = null;
  sheetWatch.current?.end();
}

export function handlePointerDown(
  context: BendDragContext,
  event: PointerEvent<SVGGElement>,
  index: number,
): void {
  if (event.button !== 0) {
    return;
  }

  // A second pointer on a handle: the drag that is on ends first
  endDrag(context);
  context.drag.current = startedDrag(context.waypoints, event, index);
  const handle = event.currentTarget;
  const sheet = handle.closest(DOM_SELECTOR.sheet);

  context.sheetWatch.current?.remove();
  context.sheetWatch.current = watchPress(context, sheet, event);

  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    // `jsdom` has no pointer capture; a pointer that is not captured still reports its moves to the handle under it
  }
}

function startedDrag(
  waypoints: readonly Point[],
  event: PointerEvent<SVGGElement>,
  index: number,
): WaypointDrag {
  return {
    pointerId: event.pointerId,
    gesture: newId(ID_PREFIX.gesture),
    index,
    start: waypoints,
    sent: [],
    isMoving: false,
    x: event.clientX,
    y: event.clientY,
  };
}

// A finger has no other buttons, and its long press stays what it is
function watchPress(
  context: BendDragContext,
  sheet: Element | null,
  event: PointerEvent<SVGGElement>,
): SheetWatch | null {
  if (sheet === null || event.pointerType === POINTER_TYPE.touch) {
    return null;
  }

  const elements = { sheet, handle: event.currentTarget };

  return watchSheet(elements, event, (stray) => handleStrayEvent(context, stray));
}

function handleStrayEvent(context: BendDragContext, stray: globalThis.PointerEvent): void {
  if (stray.type === DOM_EVENT.pointermove) {
    handlePointerMove(context, stray);
  }
  // The press can be of another pointer than the drag's
  else if (stray.type === DOM_EVENT.pointerdown) {
    endDrag(context);
  } else {
    handlePointerEnd(context, stray);
  }
}

// No further than the sheet's limit, and clamped before it is sent: `sent` holds what will be shown
function pointerAt({ screenToFlowPosition }: BendDragContext, event: DragPointer): Point {
  return clampPoint(
    snapPoint(screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false })),
  );
}

export function handlePointerMove(context: BendDragContext, event: DragPointer): void {
  const current = context.drag.current;

  if (current === null || current.pointerId !== event.pointerId) {
    return;
  }

  // The left button is up: released while another one is held (that is a move, not a pointerup), or
  // the release was lost (outside the window, over a dialog that came up in the middle of the drag).
  if ((event.buttons & 1) === 0) {
    endDrag(context);

    return;
  }

  // Another button going down or up is a move too, with the pointer where it was
  if (event.clientX === current.x && event.clientY === current.y) {
    return;
  }

  moveBend(context, current, event);
}

function moveBend(context: BendDragContext, current: WaypointDrag, event: DragPointer): void {
  current.x = event.clientX;
  current.y = event.clientY;

  if (!current.isMoving) {
    current.isMoving = true;
    holdBendDrag(true);
    context.onMoving(true);
  }

  const next = movedWaypoint(current.start, current.index, pointerAt(context, event));

  // Back at what is shown: there may be no redraw at all, and what was sent before will never be shown
  if (hasSamePoints(next, context.shown.current)) {
    current.sent.length = 0;
  } else {
    current.sent.push(next);
  }

  sendBends(context, next, { gesture: current.gesture });
}

export function handlePointerEnd(
  context: BendDragContext,
  event: Pick<globalThis.PointerEvent, 'pointerId'>,
): void {
  if (context.drag.current?.pointerId === event.pointerId) {
    endDrag(context);
  }
}

// Chromium drops the capture when another button is released, with the left one still down
export function handleLostCapture(
  context: BendDragContext,
  event: PointerEvent<SVGGElement>,
): void {
  if (context.drag.current?.pointerId !== event.pointerId) {
    return;
  }

  try {
    event.currentTarget.setPointerCapture(event.pointerId);

    // With no button down it is not taken, and nothing is thrown
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      return;
    }
  } catch {
    // The pointer is gone
  }

  endDrag(context);
}
