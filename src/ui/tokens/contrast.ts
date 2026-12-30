/** The WCAG 2.x contrast formula: https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio */

const EIGHT_BIT_MAX = 255;
const SRGB_LINEAR_LIMIT = 0.03928;
const SRGB_LINEAR_DIVISOR = 12.92;
const SRGB_OFFSET = 0.055;
const SRGB_DIVISOR = 1.055;
const SRGB_EXPONENT = 2.4;
/** The weights of R, G and B in the relative luminance L. */
const RED_WEIGHT = 0.2126;
const GREEN_WEIGHT = 0.7152;
const BLUE_WEIGHT = 0.0722;
/** The term added to both `L1` and `L2` of the contrast ratio. */
const RATIO_OFFSET = 0.05;

const HEX_RADIX = 16;
const RED_SHIFT_BITS = 16;
const GREEN_SHIFT_BITS = 8;

function channel(value: number): number {
  const share = value / EIGHT_BIT_MAX;

  if (share <= SRGB_LINEAR_LIMIT) {
    return share / SRGB_LINEAR_DIVISOR;
  }

  return ((share + SRGB_OFFSET) / SRGB_DIVISOR) ** SRGB_EXPONENT;
}

export function parseHex(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());

  if (!match?.[1]) {
    throw new Error(`Not a #rrggbb colour: ${hex}`);
  }

  const packed = parseInt(match[1], HEX_RADIX);

  return [
    (packed >> RED_SHIFT_BITS) & EIGHT_BIT_MAX,
    (packed >> GREEN_SHIFT_BITS) & EIGHT_BIT_MAX,
    packed & EIGHT_BIT_MAX,
  ];
}

export function relativeLuminance(hex: string): number {
  const [red, green, blue] = parseHex(hex);

  return RED_WEIGHT * channel(red) + GREEN_WEIGHT * channel(green) + BLUE_WEIGHT * channel(blue);
}

export function contrastRatio(first: string, second: string): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);

  return (
    (Math.max(firstLuminance, secondLuminance) + RATIO_OFFSET) /
    (Math.min(firstLuminance, secondLuminance) + RATIO_OFFSET)
  );
}
