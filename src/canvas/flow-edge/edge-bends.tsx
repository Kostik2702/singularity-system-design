import type { EdgeBendsProps } from '@/common/types/canvas/flow-edge';
import { WaypointGhosts } from '@/canvas/waypoint-ghosts';
import { WaypointHandles } from '@/canvas/waypoint-handles';

/** What the selected edge of a sheet with handles shows to shape its line. */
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
      {/* the ghosts first, so that a handle is over a ghost whose area of click it shares */}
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
