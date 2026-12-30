// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { inlineConstants, readMaps, type ConstantFiles } from './inline-constants';

const COLORS = '/app/src/common/constants/colors.ts';
const FILES: ConstantFiles = new Map([
  [COLORS, readMaps(COLORS, `export const COLOR = { red: 'crimson' } as const;`)],
]);

describe('a name declared inside a static block', () => {
  it('is hidden by a var of a nested block', async () => {
    const code = `import { COLOR } from './colors';
class Palette { static { if (ready) { var COLOR = own; } f(COLOR.red); } }`;

    const result = await inlineConstants({ code, id: '/app/src/a.ts' }, FILES, async () => COLORS);

    expect(result).toBeNull();
  });
});
