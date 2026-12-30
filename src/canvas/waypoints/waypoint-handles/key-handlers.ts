import type { KeyboardEvent, MouseEvent } from 'react';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import type { BendDragContext } from '@/common/types/canvas/waypoints/waypoint-handles';
import { movedWaypoint, nudgedWaypoint } from '@/canvas/waypoints/waypoint-edit';
import { removeBend, sendBends } from './bend-commands';

export function handleKeyDown(
  context: BendDragContext,
  event: KeyboardEvent<SVGGElement>,
  index: number,
): void {
  const point = context.waypoints[index];

  if (point === undefined) {
    return;
  }

  if (event.key === KEYBOARD_KEY.delete || event.key === KEYBOARD_KEY.backspace) {
    event.preventDefault();
    event.stopPropagation();
    removeBend(context, index, event.currentTarget);

    return;
  }

  const moved = nudgedWaypoint(point, event.key, { isLarge: event.shiftKey });

  if (moved === null) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();

  // At the limit the key moves nothing, and nothing is sent
  if (moved.x === point.x && moved.y === point.y) {
    return;
  }

  sendBends(context, movedWaypoint(context.waypoints, index, moved), { arrowBend: index });
}

export function handleDoubleClick(
  context: BendDragContext,
  event: MouseEvent<SVGGElement>,
  index: number,
): void {
  event.stopPropagation();
  removeBend(context, index, event.currentTarget);
}
