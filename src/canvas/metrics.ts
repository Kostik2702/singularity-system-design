/**
 * The only place with numbers React Flow needs as numbers. Every one is a multiple of the design
 * system's step (`--spacing`), and metrics.test.ts ties them to tokens.css.
 */
export const SPACING_STEP = 4;

/** 46 steps. */
export const NODE_WIDTH = 46 * SPACING_STEP;
/** 16 steps; the same value as `--spacing-node`. */
export const NODE_HEIGHT = 16 * SPACING_STEP;
/** Node positions snap to this grid: 3 steps. */
export const SNAP_STEP = 3 * SPACING_STEP;
/** Distance between the background dots: 6 steps. */
export const DOT_GAP = 6 * SPACING_STEP;

/** The initial view never zooms in past 100%. */
export const FIT_VIEW_MAX_ZOOM = 1;

export function snapToGrid(value: number): number {
  const snapped = Math.round(value / SNAP_STEP) * SNAP_STEP;
  // Math.round(-0.4) is -0, which is not equal to 0 under Object.is
  return snapped === 0 ? 0 : snapped;
}
