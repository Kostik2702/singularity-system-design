import { SCHEMA_COMMAND } from '@/common/constants/editor/schema-command';
import type { Point } from '@/common/types/canvas/point';
import type { WaypointCommandSender } from '@/common/types/canvas/sheet-context';
import type { BendDragContext } from '@/common/types/canvas/waypoints/waypoint-handles';
import { focusAfterRemoval } from '@/canvas/sheet-controller';
import { withoutWaypoint } from '@/canvas/waypoints/waypoint-edit';

export function sendBends(
  { send, edgeId }: BendDragContext,
  next: readonly Point[],
  options?: Parameters<WaypointCommandSender>[1],
): void {
  send({ type: SCHEMA_COMMAND.setEdgeWaypoints, id: edgeId, waypoints: next }, options);
}

export function removeBend(context: BendDragContext, index: number, element: Element): void {
  focusAfterRemoval(element, index, context.waypoints.length);
  sendBends(context, withoutWaypoint(context.waypoints, index));
}
