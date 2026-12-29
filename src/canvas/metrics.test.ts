import { describe, expect, it } from 'vitest';
import { darkTokens, lightTokens } from '../ui/tokens/read-tokens';
import {
  DOT_GAP,
  DOTS_MIN_ZOOM,
  EDGE_CORNER_RADIUS,
  EDGE_DASH,
  EDGE_LABEL_PADDING,
  EDGE_LABEL_MAX_WIDTH,
  EDGE_LABEL_RADIUS,
  EDGE_STROKE,
  EDGE_STROKE_SELECTED,
  DOT_RADIUS,
  HANDLE_SIZE,
  NODE_HEIGHT,
  NODE_WIDTH,
  NOTE_HEIGHT,
  SELF_LOOP_RADIUS,
  SELF_LOOP_REACH,
  SNAP_STEP,
  SPACING_STEP,
  WAYPOINT_LARGE_STEP,
  ZOOM_MAX,
  ZOOM_MIN,
  snapToGrid,
} from './metrics';

const px = (token: string | undefined): number => {
  const match = /^(\d+)px$/.exec(token ?? '');

  if (match === null) {
    throw new Error(`Token is not a px value: ${token}`);
  }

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
    ['NOTE_HEIGHT', NOTE_HEIGHT, 88],
    ['SNAP_STEP', SNAP_STEP, 12],
    ['DOT_GAP', DOT_GAP, 24],
  ])('%s is %i, a whole number of steps', (_name, value, expected) => {
    expect(value).toBe(expected);
    expect(value % px(darkTokens['--spacing'])).toBe(0);
  });
});

describe('zoom range', () => {
  it('is 25% to 200%', () => {
    expect(ZOOM_MIN).toBe(0.25);
    expect(ZOOM_MAX).toBe(2);
  });

  it('the background dots stay at least as far apart on the screen as at the old 50% minimum', () => {
    expect(DOTS_MIN_ZOOM).toBeGreaterThanOrEqual(0.5);
    expect(DOTS_MIN_ZOOM).toBeGreaterThan(ZOOM_MIN);
    expect(DOTS_MIN_ZOOM).toBeLessThanOrEqual(1);
    expect(DOT_GAP * DOTS_MIN_ZOOM).toBeGreaterThanOrEqual(12);
  });
});

describe('node look tokens', () => {
  it('the icon tile is 28 and the type key is 11, as on the mockup', () => {
    expect(darkTokens['--spacing-node-icon']).toBe('28px');
    expect(darkTokens['--text-key']).toBe('11px');
  });

  it('background dots are 1px in radius', () => {
    expect(DOT_RADIUS).toBe(1);
  });
});

describe('edge metrics', () => {
  it('the dash, the label padding and the connection point are whole steps', () => {
    const step = px(darkTokens['--spacing']);

    expect(EDGE_DASH.split(' ').map(Number)).toEqual([8, 4]);

    for (const value of [...EDGE_DASH.split(' ').map(Number), ...EDGE_LABEL_PADDING, HANDLE_SIZE]) {
      expect(value % step).toBe(0);
    }

    expect(HANDLE_SIZE).toBe(12);
  });

  it('the corner of the label box is --radius-sm', () => {
    expect(EDGE_LABEL_RADIUS).toBe(px(darkTokens['--radius-sm']));
  });

  it('the loop of an edge from a node to itself is a whole number of steps, and its corners fit in it', () => {
    const step = px(darkTokens['--spacing']);

    expect(SELF_LOOP_REACH % step).toBe(0);
    expect(SELF_LOOP_RADIUS % step).toBe(0);
    expect(SELF_LOOP_REACH).toBeGreaterThan(2 * SELF_LOOP_RADIUS);
  });

  it('the corner radius is React Flow smoothstep default, so a bend-free edge is unchanged', () => {
    expect(EDGE_CORNER_RADIUS).toBe(5);
    expect(EDGE_CORNER_RADIUS).toBeLessThan(SELF_LOOP_RADIUS);
  });

  it('the Shift+arrow step of a bend handle is 4 grid steps, so the handle stays on the grid', () => {
    expect(WAYPOINT_LARGE_STEP).toBe(48);
    expect(WAYPOINT_LARGE_STEP).toBe(4 * SNAP_STEP);
    expect(WAYPOINT_LARGE_STEP % SNAP_STEP).toBe(0);
    expect(WAYPOINT_LARGE_STEP).toBeGreaterThan(SNAP_STEP);
  });

  it('a selected line is heavier than a plain one', () => {
    expect(EDGE_STROKE_SELECTED).toBeGreaterThan(EDGE_STROKE);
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

describe('EDGE_LABEL_MAX_WIDTH', () => {
  it('is 240 px of the sheet, a whole number of grid steps', () => {
    expect(EDGE_LABEL_MAX_WIDTH).toBe(240);
    expect(EDGE_LABEL_MAX_WIDTH % SNAP_STEP).toBe(0);
  });
});
