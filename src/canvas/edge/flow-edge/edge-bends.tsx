import type { EdgeBendsProps } from '@/common/types/canvas/edge/flow-edge';
import { WaypointGhosts } from '@/canvas/waypoints/waypoint-ghosts';
import { WaypointHandles } from '@/canvas/waypoints/waypoint-handles';

export function EdgeBends({
  edgeId,
  points,
  bends,
  label,
  send,
  onAdd,
  onDoubleClick,
  onMoving,
}: EdgeBendsProps) {
  return (
    <>
      {/* The ghosts first, so that a handle is over a ghost whose area of click it shares */}
      <WaypointGhosts
        edgeId={edgeId}
        points={points}
        waypoints={bends ?? []}
        label={label}
        onAdd={onAdd}
        onDoubleClick={onDoubleClick}
      />
      {bends !== undefined && (
        <WaypointHandles edgeId={edgeId} waypoints={bends} send={send} onMoving={onMoving} />
      )}
    </>
  );
}
