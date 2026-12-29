import type { EdgeEndInfo } from '@/common/types/features/contracts/slice';
import type { SidesHeaderProps } from '@/common/types/features/contracts/sides-header';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { getEdgeType } from '@/model/registry';
import { rolesOf } from '@/features/contracts/roles';
import { participantOf } from '@/features/contracts/rows';
import { Link } from './link';
import { NodeCard } from './node-card';

/** Шапка сторон (ux.md §1.1 п. 3): строится из схемы, без файла контрактов (К-10); цепочка - три карточки. */
export function SidesHeader({ edges, queue, t }: SidesHeaderProps) {
  const first = edges[0];

  if (first === undefined) {
    return null;
  }

  const second = edges[1];

  if (second !== undefined && queue !== null) {
    const queueEnd: EdgeEndInfo = { id: queue.id, name: queue.name, type: NODE_TYPE.queue };

    return (
      <div data-testid="contracts-sides" className="flex items-center gap-1">
        <NodeCard end={participantOf(first, queue.id)} role="participant" t={t} />
        <Link edge={first} label={getEdgeType(first.type).label} />
        <NodeCard end={queueEnd} role="queue" t={t} />
        <Link edge={second} label={getEdgeType(second.type).label} />
        <NodeCard end={participantOf(second, queue.id)} role="participant" t={t} />
      </div>
    );
  }

  const [fromRole, toRole] = rolesOf(first);
  const typeLabel = getEdgeType(first.type).label;

  return (
    <div data-testid="contracts-sides" className="flex items-center gap-1">
      <NodeCard end={first.from} role={fromRole} t={t} />
      <Link edge={first} label={first.name === '' ? typeLabel : `${typeLabel} · ${first.name}`} />
      <NodeCard end={first.to} role={toRole} t={t} />
    </div>
  );
}
