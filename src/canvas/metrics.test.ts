import { describe, expect, it } from 'vitest';
import { darkTokens, lightTokens } from '../ui/tokens/read-tokens';
import { DOT_GAP, NODE_HEIGHT, NODE_WIDTH, SNAP_STEP, SPACING_STEP, snapToGrid } from './metrics';

const px = (token: string | undefined): number => {
  const match = /^(\d+)px$/.exec(token ?? '');
  if (match === null) throw new Error(`Token is not a px value: ${token}`);
  return Number(match[1]);
};

describe('canvas metrics vs design tokens', () => {
  it('uses the same base step as --spacing', () => {
    expect(SPACING_STEP).toBe(px(darkTokens['--spacing']));
  });

  it('node height is --spacing-node, in both themes', () => {
    expect(NODE_HEIGHT).toBe(px(darkTokens['--spacing-node']));
    expect(lightTokens['--spacing-node']).toBeUndefined();
  });

  it.each([
    ['NODE_WIDTH', NODE_WIDTH, 184],
    ['NODE_HEIGHT', NODE_HEIGHT, 64],
    ['SNAP_STEP', SNAP_STEP, 12],
    ['DOT_GAP', DOT_GAP, 24],
  ])('%s is %i, a whole number of steps', (_name, value, expected) => {
    expect(value).toBe(expected);
    expect(value % px(darkTokens['--spacing'])).toBe(0);
  });
});

describe('snapToGrid', () => {
  it.each([
    [0, 0],
    [5, 0],
    [6, 12],
    [11, 12],
    [13, 12],
    [101, 96],
    [-5, 0],
    [-7, -12],
    [-0.4, 0],
  ])('%d -> %d', (value, expected) => {
    expect(snapToGrid(value)).toBe(expected);
  });

  it('never returns negative zero', () => {
    expect(Object.is(snapToGrid(-0.4), 0)).toBe(true);
  });
});
