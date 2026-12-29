import type { IconName } from './icon';

/** `xs` is 24px (palette), `sm` 28px (node on the sheet), `md` 32px (inspector). */
export type TypeTileSize = 'xs' | 'sm' | 'md';

export interface TypeTileProps {
  /** The `<name>` of the token `--color-<name>`. The feature knows the type registry, `ui` does not. */
  colorToken: string;
  icon: IconName;
  size: TypeTileSize;
}

export interface TypeTileClasses {
  box: string;
  radius: string;
}
