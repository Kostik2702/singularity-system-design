import type {
  TypeTileSize,
  TypeTileProps,
  TypeTileClasses,
} from '@/common/types/ui/components/type-tile';
import { Icon } from '@/ui/components/icon';

const sizeClass: Record<TypeTileSize, TypeTileClasses> = {
  xs: { box: 'size-control-xs', radius: 'rounded-sm' },
  sm: { box: 'size-node-icon', radius: 'rounded-md' },
  md: { box: 'size-control-md', radius: 'rounded-md' },
};

export function TypeTile({ colorToken, icon, size }: TypeTileProps) {
  const { box, radius } = sizeClass[size];

  return (
    <span
      className={`grid ${box} shrink-0 place-items-center ${radius}`}
      style={{
        color: `var(--color-${colorToken})`,
        backgroundColor: `color-mix(in srgb, var(--color-${colorToken}) 15%, transparent)`,
      }}
    >
      <Icon name={icon} />
    </span>
  );
}
