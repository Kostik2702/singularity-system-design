import { describe, expect, it } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import { NODE_HEIGHT, NODE_WIDTH } from '@/canvas/metrics';
import { handleAnchor } from '@/canvas/geometry';
import { orthogonalPath } from './edge-path';
import {
  SIDE_PAIRS,
  ORIGIN,
  type Placement,
  isWithin,
  violations,
  nodesAt,
  lineViolations,
  BROKEN,
} from './testing/line-rules';

describe('orthogonalPath when the search runs out of its steps', () => {
  // Each input used up the 20000 steps of the search that keeps the nodes in the way
  // and was then drawn through the target node
  it.each([
    [
      'left -> right, target 192,288',
      {
        sourceSide: 'left',
        targetSide: 'right',
        targetCorner: { x: 192, y: 288 },
        bends: [
          { x: 336, y: -216 },
          { x: 324, y: 528 },
          { x: 300, y: -684 },
        ],
      },
    ],
    [
      'right -> top, target 588,84',
      {
        sourceSide: 'right',
        targetSide: 'top',
        targetCorner: { x: 588, y: 84 },
        bends: [
          { x: 696, y: 468 },
          { x: 696, y: -372 },
          { x: 660, y: 204 },
        ],
      },
    ],
  ] as const)(
    '%s: the line keeps every rule, in particular it does not go through a node',
    (_name, { sourceSide, targetSide, targetCorner, bends }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });

      const found = lineViolations(nodes, bends);

      expect(found).toEqual([]);
    },
  );

  // The searches that keep the nodes in the way give up (the step limit, or the 16 searches with lanes)
  // before they have a line that does not run over itself: the first way found is drawn, so it may run over itself
  it.each([
    [
      'left -> top, target -180,-96',
      {
        sourceSide: 'left',
        targetSide: 'top',
        targetCorner: { x: -180, y: -96 },
        bends: [
          { x: 732, y: 12 },
          { x: 12, y: -12 },
        ],
      },
    ],
    [
      'bottom -> right, target -204,0',
      {
        sourceSide: 'bottom',
        targetSide: 'right',
        targetCorner: { x: -204, y: 0 },
        bends: [
          { x: -96, y: -180 },
          { x: 132, y: 432 },
          { x: 108, y: -60 },
        ],
      },
    ],
  ] as const)(
    '%s: the line that is drawn when the search gives up leaves and enters from outside, keeps every bend and goes through no node',
    (_name, { sourceSide, targetSide, targetCorner, bends }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });

      const found = lineViolations(nodes, bends);

      expect(found.filter((what) => !what.startsWith(BROKEN.overlap))).toEqual([]);
    },
  );
});

describe('orthogonalPath with the nodes closer than a handle ring', () => {
  // Nodes snap to 12 and are 184 wide, so two side by side are 8 apart: the 6 px rings of their handles
  // overlap and no line keeps both clear. The line goes round both nodes, never through one.
  it.each([
    [
      'right -> left, target 192,0',
      { sourceSide: 'right', targetSide: 'left', targetCorner: { x: 192, y: 0 }, bends: [] },
    ],
    [
      'bottom -> top, target 0,72',
      { sourceSide: 'bottom', targetSide: 'top', targetCorner: { x: 0, y: 72 }, bends: [] },
    ],
    [
      'right -> right, target -192,24, a bend',
      {
        sourceSide: 'right',
        targetSide: 'right',
        targetCorner: { x: -192, y: 24 },
        bends: [{ x: 96, y: -96 }],
      },
    ],
    [
      'top -> bottom, target 24,-72, two bends',
      {
        sourceSide: 'top',
        targetSide: 'bottom',
        targetCorner: { x: 24, y: -72 },
        bends: [
          { x: -120, y: -24 },
          { x: 300, y: -36 },
        ],
      },
    ],
    [
      'left -> left, target 192,0, a bend in a ring',
      {
        sourceSide: 'left',
        targetSide: 'left',
        targetCorner: { x: 192, y: 0 },
        bends: [{ x: 190, y: -3 }],
      },
    ],
  ] as const)(
    '%s: the line keeps every rule, in particular it does not go through a node',
    (_name, { sourceSide, targetSide, targetCorner, bends }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });

      const found = lineViolations(nodes, bends);

      expect(found).toEqual([]);
    },
  );

  it('goes out past the end of the gap between two nodes 8 apart and back into it, not through them', () => {
    const source = handleAnchor(ORIGIN, 'bottom' as never);
    const target = handleAnchor({ x: 0, y: 72 }, 'top' as never);

    const { points } = orthogonalPath({ source, target }, []);

    expect(points.map((point) => `${point.x},${point.y}`).join(' ')).toBe(
      '92,70 92,71 208,71 208,65 92,65 92,66',
    );
  });

  /** The places the other node snaps to where the handle rings of the two overlap, not the nodes. */
  function snappedCorners(): Point[] {
    const corners: Point[] = [];

    for (let x = -192; x <= 192; x += 12) {
      for (let y = -72; y <= 72; y += 12) {
        if (Math.abs(x) >= NODE_WIDTH || Math.abs(y) >= NODE_HEIGHT) {
          corners.push({ x, y });
        }
      }
    }

    return corners;
  }

  function ringCases(targetCorner: Point) {
    return SIDE_PAIRS.flatMap(({ sourceSide, targetSide }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });
      const { source, target, rects } = nodes;
      const mid = { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 };
      const where = `target ${targetCorner.x},${targetCorner.y} ${sourceSide}->${targetSide}`;
      const bendLists = [
        [],
        [{ x: mid.x + 120, y: mid.y - 96 }],
        [{ x: source.x - 96, y: source.y + 96 }],
        [{ x: target.x + 24, y: target.y - 120 }],
      ];

      return bendLists
        .filter((bends) => !bends.some((bend) => rects.some((rect) => isWithin(rect, bend, 0))))
        .map((bends) => ({ nodes, where, bends }));
    });
  }

  it('keeps every rule of the line for every side pair and every place of the other node that snaps, 0 or 1 bend', () => {
    const cases = snappedCorners().flatMap(ringCases);
    const tried = cases.length;

    const broken = cases.flatMap(({ nodes, where, bends }) =>
      lineViolations(nodes, bends).map(
        (what) => `${what}: ${where} bends ${JSON.stringify(bends)}`,
      ),
    );

    expect(tried).toBeGreaterThan(5000);
    expect(broken.slice(0, 20), `${broken.length} broken of ${tried}`).toEqual([]);
  });
});

describe('orthogonalPath when the steps of one line run out round the bodies', () => {
  const route = (placement: Placement, bends: readonly Point[]) => {
    const nodes = nodesAt(placement);
    const { points } = orthogonalPath({ source: nodes.source, target: nodes.target }, bends);
    const found = violations(points, nodes, bends);

    return { found, line: points.map((point) => `${point.x},${point.y}`).join(' ') };
  };

  // The other searches use up all of MOST_LINE_STEPS (60000), none is left to go round the bodies.
  // Without the limit the search finds a line outside the nodes, so this line is how the limit shows.
  it('with no step left for the search round the bodies the line stays the open one, through the nodes', () => {
    const placement: Placement = {
      sourceSide: 'right',
      targetSide: 'bottom',
      targetCorner: { x: 48, y: -72 },
    };

    const { found, line } = route(placement, [
      { x: -228, y: -276 },
      { x: -468, y: -24 },
      { x: 252, y: -240 },
      { x: 192, y: 288 },
      { x: 456, y: -180 },
      { x: 12, y: -252 },
      { x: -480, y: -312 },
      { x: 252, y: 96 },
    ]);

    expect(found.some((what) => what.startsWith(BROKEN.node))).toBe(true);
    expect(line).toBe(
      '190,32 -228,32 -228,-276 -468,-276 -468,-24 252,-24 252,-240 192,-240 192,288 456,288 456,-180 12,-180 12,-252 -480,-252 -480,-312 252,-312 252,96 140,96 140,-2',
    );
  });

  // The search round the bodies is cut off at what is left of the 60000 steps and draws the first way found,
  // which runs over itself. A larger limit finds a way that does not, so raising it changes the line.
  it.each([
    [
      'top -> bottom, target -192,156',
      {
        sourceSide: 'top',
        targetSide: 'bottom',
        targetCorner: { x: -192, y: 156 },
        bends: [
          { x: -24, y: 156 },
          { x: -396, y: -108 },
          { x: -36, y: 156 },
          { x: -12, y: -72 },
        ],
        expected:
          '92,-6 92,-24 -24,-24 -24,156 -216,156 -216,-108 -396,-108 -396,156 -24,156 -24,-72 -4,-72 -4,244 -100,244 -100,226',
      },
    ],
    [
      'bottom -> top, target 228,36',
      {
        sourceSide: 'bottom',
        targetSide: 'top',
        targetCorner: { x: 228, y: 36 },
        bends: [
          { x: -468, y: 312 },
          { x: -396, y: -300 },
          { x: -216, y: 312 },
          { x: -132, y: -72 },
          { x: 228, y: 84 },
          { x: -288, y: 312 },
        ],
        expected:
          '92,70 92,312 -468,312 -468,-300 -216,-300 -216,312 -132,312 -132,-72 228,-72 228,124 -288,124 -288,312 208,312 208,12 320,12 320,30',
      },
    ],
  ] as const)(
    '%s: the way found before the steps ran out is drawn, as it is',
    (_name, { sourceSide, targetSide, targetCorner, bends, expected }) => {
      const { found, line } = route({ sourceSide, targetSide, targetCorner }, bends);

      expect(found.every((what) => what.startsWith(BROKEN.overlap))).toBe(true);
      expect(found.length).toBeGreaterThan(0);
      expect(line).toBe(expected);
    },
  );

  // No search finds a line that does not run over itself inside the steps: the first way of the last one
  // (`round.plain`) is drawn, not the open line through a node, as keeping out of nodes matters more.
  it.each([
    [
      'top -> bottom, target -192,156',
      {
        sourceSide: 'top',
        targetSide: 'bottom',
        targetCorner: { x: -192, y: 156 },
        bends: [
          { x: -24, y: 156 },
          { x: -396, y: -108 },
          { x: -36, y: 156 },
          { x: -12, y: -72 },
        ],
      },
    ],
    [
      'top -> left, target -180,-72',
      {
        sourceSide: 'top',
        targetSide: 'left',
        targetCorner: { x: -180, y: -72 },
        bends: [
          { x: -108, y: 144 },
          { x: -300, y: 48 },
          { x: 84, y: 0 },
          { x: 216, y: -120 },
          { x: -84, y: -348 },
          { x: 84, y: 0 },
        ],
      },
    ],
    [
      'bottom -> top, target 60,72',
      {
        sourceSide: 'bottom',
        targetSide: 'top',
        targetCorner: { x: 60, y: 72 },
        bends: [
          { x: 252, y: 132 },
          { x: -288, y: 216 },
          { x: -348, y: -48 },
          { x: 420, y: -276 },
          { x: 132, y: 204 },
          { x: 252, y: 120 },
          { x: 444, y: -324 },
        ],
      },
    ],
  ] as const)(
    '%s: with no line from the lanes the line keeps out of the nodes, though it may run over itself',
    (_name, { sourceSide, targetSide, targetCorner, bends }) => {
      const { found } = route({ sourceSide, targetSide, targetCorner }, bends);

      expect(found.filter((what) => !what.startsWith(BROKEN.overlap))).toEqual([]);
    },
  );
});
