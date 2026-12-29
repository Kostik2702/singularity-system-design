import type { NodeCardProps } from '../../../common/types/features/contracts/sides-header';
import { getNodeType } from '../../../model/registry';
import { TypeTile } from '../../../ui/components/type-tile';

export function NodeCard({ end, role, t }: NodeCardProps) {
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
