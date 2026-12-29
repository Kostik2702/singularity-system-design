import { Icon, type IconName } from '../icon';

/** xs - 24px (палитра), sm - 28px (узел листа), md - 32px (инспектор). */
export type TypeTileSize = 'xs' | 'sm' | 'md';

export type TypeTileProps = {
  /** Имя цветового токена типа (`--color-<имя>`): реестр типов знает фича, не ui. */
  colorToken: string;
  icon: IconName;
  size: TypeTileSize;
};

const sizeClass: Record<TypeTileSize, { box: string; radius: string }> = {
  xs: { box: 'size-control-xs', radius: 'rounded-sm' },
  sm: { box: 'size-node-icon', radius: 'rounded-md' },
  md: { box: 'size-control-md', radius: 'rounded-md' },
};

/** Значок типа узла на подложке: цвет типа и тот же цвет с альфой 15 %, как на макете. */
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
