/** The WCAG 2.x contrast formula: https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio */

const EIGHT_BIT_MAX = 255;
const SRGB_LINEAR_LIMIT = 0.03928;
const SRGB_LINEAR_DIVISOR = 12.92;
const SRGB_OFFSET = 0.055;
const SRGB_DIVISOR = 1.055;
const SRGB_EXPONENT = 2.4;
/** The weights of R, G and B in the relative luminance L. */
const R_WEIGHT = 0.2126;
const G_WEIGHT = 0.7152;
const B_WEIGHT = 0.0722;
/** The term added to both L1 and L2 of the contrast ratio. */
const RATIO_OFFSET = 0.05;

const HEX_RADIX = 16;
const R_SHIFT_BITS = 16;
const G_SHIFT_BITS = 8;

function channel(c: number): number {
  const s = c / EIGHT_BIT_MAX;

  if (s <= SRGB_LINEAR_LIMIT) {
    return s / SRGB_LINEAR_DIVISOR;
  }

  return ((s + SRGB_OFFSET) / SRGB_DIVISOR) ** SRGB_EXPONENT;
}

export function parseHex(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());

  if (!m?.[1]) {
    throw new Error(`Not a #rrggbb colour: ${hex}`);
  }

  const n = parseInt(m[1], HEX_RADIX);

  return [
    (n >> R_SHIFT_BITS) & EIGHT_BIT_MAX,
    (n >> G_SHIFT_BITS) & EIGHT_BIT_MAX,
    n & EIGHT_BIT_MAX,
  ];
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex);

  return R_WEIGHT * channel(r) + G_WEIGHT * channel(g) + B_WEIGHT * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);

  return (Math.max(la, lb) + RATIO_OFFSET) / (Math.min(la, lb) + RATIO_OFFSET);
}
