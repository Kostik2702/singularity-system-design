import type { EdgeEndInfo, SliceEdge } from '../../common/types/features/contracts/slice';
import type {
  NodeCardProps,
  SidesHeaderProps,
  SidesLinkProps,
} from '../../common/types/features/contracts/sides-header';
import { EDGE_LINE } from '../../common/constants/model/edge-line';
import { EDGE_ARROWS } from '../../common/constants/model/edge-arrows';
import { NODE_TYPE } from '../../common/constants/model/node-type';
import { getEdgeType, getNodeType } from '../../model/registry';
import { TypeTile } from '../../ui/components/type-tile';
import { rolesOf } from './roles';

function NodeCard({ end, role, t }: NodeCardProps) {
  const def = getNodeType(end.type);

  return (
    <div
      data-end={end.id}
      className="flex min-w-0 max-w-48 flex-1 items-center gap-2 rounded-md border border-border bg-node px-2 py-1.5"
    >
      <TypeTile colorToken={def.colorToken} icon={def.icon} size="md" />
      <div className="min-w-0">
        <div className="truncate text-body font-semibold text-text" title={end.name}>
          {end.name}
        </div>
        <div className="truncate text-caption text-faint">
          {def.label} · {t(`role.${role}`)}
        </div>
      </div>
    </div>
  );
}

// forced-colors paints the transparent borders too, so the arrowheads are clipped back to triangles
const lineClass = (dashed: boolean, both: boolean) =>
  `relative h-0 w-full border-t-[1.5px] border-edge ${dashed ? 'border-dashed' : ''} after:absolute after:top-[-6px] after:right-[-1px] after:border-y-[5px] after:border-y-transparent after:border-l-[8px] after:border-l-edge forced-colors:after:[clip-path:polygon(0_0,100%_50%,0_100%)] after:content-[''] ${both ? "before:absolute before:top-[-6px] before:left-[-1px] before:border-y-[5px] before:border-y-transparent before:border-r-[8px] before:border-r-edge forced-colors:before:[clip-path:polygon(100%_0,0_50%,100%_100%)] before:content-['']" : ''}`;

function Link({ edge, label }: SidesLinkProps) {
  const def = getEdgeType(edge.type);

  return (
    <div aria-hidden="true" className="flex min-w-16 flex-1 flex-col items-center gap-1 px-1">
      <span className="max-w-full truncate text-caption text-muted">{label}</span>
      <span className={lineClass(def.line === EDGE_LINE.dashed, def.arrows === EDGE_ARROWS.both)} />
    </div>
  );
}

/** Шапка сторон (ux.md §1.1 п. 3): строится из схемы, без файла контрактов (К-10); цепочка - три карточки. */
export function SidesHeader({ edges, queue, t }: SidesHeaderProps) {
  const first = edges[0];

  if (first === undefined) {
    return null;
  }

  const second = edges[1];

  if (second !== undefined && queue !== null) {
    const side = (e: SliceEdge) => (e.from.id === queue.id ? e.to : e.from);
    const q: EdgeEndInfo = { id: queue.id, name: queue.name, type: NODE_TYPE.queue };

    return (
      <div data-testid="contracts-sides" className="flex items-center gap-1">
        <NodeCard end={side(first)} role="participant" t={t} />
        <Link edge={first} label={getEdgeType(first.type).label} />
        <NodeCard end={q} role="queue" t={t} />
        <Link edge={second} label={getEdgeType(second.type).label} />
        <NodeCard end={side(second)} role="participant" t={t} />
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
