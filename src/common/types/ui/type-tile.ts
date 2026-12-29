import type { IconName } from './icon';

/** xs - 24px (палитра), sm - 28px (узел листа), md - 32px (инспектор). */
export type TypeTileSize = 'xs' | 'sm' | 'md';

export interface TypeTileProps {
  /** Имя цветового токена типа (`--color-<имя>`): реестр типов знает фича, не ui. */
  colorToken: string;
  icon: IconName;
  size: TypeTileSize;
}

export interface TypeTileClasses {
  box: string;
  radius: string;
}
