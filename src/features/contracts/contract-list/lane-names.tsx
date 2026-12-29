import type { LaneNamesProps } from '../../../common/types/features/contracts/contract-list';

export function LaneNames({ lanes }: LaneNamesProps) {
  return (
    <div aria-hidden="true" className="flex justify-between text-caption text-muted">
      {lanes.map((lane) => (
        <span key={lane.id} className="max-w-1/3 truncate">
          {lane.name}
        </span>
      ))}
    </div>
  );
}
