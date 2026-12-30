import { describe, expect, it } from 'vitest';
import type { EdgeLane } from '@/common/types/canvas/edge-path/edge-lanes';
import type { Point } from '@/common/types/canvas/point';
import { EDGE_CORNER_RADIUS, NODE_HEIGHT, NODE_WIDTH, SNAP_STEP } from '@/canvas/metrics';
import { handleAnchor, nearestSides } from '@/canvas/geometry';
import { smoothStepCorners } from '@/canvas/xyflow-adapter';
import { laneAssignments, laneMembers, lanePath, laneWatch, LANE_LABEL_PITCH } from './edge-lanes';

type In = Parameters<typeof laneAssignments>[0][number];

function createEdge(id: string, source: string, target: string): In {
  return { id, source, target, data: {} };
}

function createBentEdge(id: string, source: string, target: string): In {
  return { id, source, target, data: { waypoints: [{ x: 1, y: 1 }] } };
}

describe('laneAssignments: which edges share a pair of nodes (SSD-355)', () => {
  it('gives a single edge no lane: it is drawn as it always was', () => {
    const lanes = laneAssignments([createEdge('e1', 'a', 'b'), createEdge('e2', 'a', 'c')]);

    expect(lanes.size).toBe(0);
  });

  it('gives the edges of one pair a lane each in the order of their ids, whatever the order of the list', () => {
    const lanes = laneAssignments([
      createEdge('e2', 'a', 'b'),
      createEdge('e1', 'a', 'b'),
      createEdge('e3', 'a', 'c'),
    ]);

    expect(lanes.get('e1')).toEqual({ index: 0, count: 2, isReversed: false });
    expect(lanes.get('e2')).toEqual({ index: 1, count: 2, isReversed: false });
    expect(lanes.has('e3')).toBe(false);
  });

  it('takes the pair unordered: a→b, b→a and a→b are three lanes, and the one against the order of the ids is reversed', () => {
    const lanes = laneAssignments([
      createEdge('e1', 'a', 'b'),
      createEdge('e2', 'b', 'a'),
      createEdge('e3', 'a', 'b'),
    ]);

    expect([...lanes.values()].map((lane) => lane.count)).toEqual([3, 3, 3]);
    expect(lanes.get('e1')?.isReversed).toBe(false);
    expect(lanes.get('e2')?.isReversed).toBe(true);
    expect(lanes.get('e3')?.isReversed).toBe(false);
    expect(new Set([...lanes.values()].map((lane) => lane.index))).toEqual(new Set([0, 1, 2]));
  });

  it('leaves an edge with bends alone and does not count it: one automatic edge left is a single edge', () => {
    expect(laneAssignments([createEdge('e1', 'a', 'b'), createBentEdge('e2', 'a', 'b')]).size).toBe(
      0,
    );
    const three = laneAssignments([
      createEdge('e1', 'a', 'b'),
      createBentEdge('e2', 'b', 'a'),
      createEdge('e3', 'b', 'a'),
    ]);

    expect(three.has('e2')).toBe(false);
    expect(three.get('e1')?.count).toBe(2);
  });

  it('never gives a loop a lane', () => {
    expect(laneAssignments([createEdge('e1', 'a', 'a'), createEdge('e2', 'a', 'a')]).size).toBe(0);
  });

  it('is worked out once per set of edges: the same list, or one that is equal, gives the very map, and an untouched group keeps its lane objects', () => {
    const first = [
      createEdge('e1', 'a', 'b'),
      createEdge('e2', 'a', 'b'),
      createEdge('e3', 'c', 'd'),
    ];
    const lanes = laneAssignments(first);

    expect(laneAssignments(first)).toBe(lanes);
    expect(laneAssignments(first.map((edge) => ({ ...edge })))).toBe(lanes);
    const more = laneAssignments([...first, createEdge('e4', 'c', 'd')]);

    expect(more).not.toBe(lanes);
    expect(more.get('e1')).toBe(lanes.get('e1'));
    expect(more.get('e3')?.count).toBe(2);
  });
});

/** The anchors of an edge from the node at `from` to the node at `to`, the way the sheet draws it. */
function anchors(from: Point, to: Point) {
  const sides = nearestSides(from, to);

  return { source: handleAnchor(from, sides.source), target: handleAnchor(to, sides.target) };
}

const POINT_A: Point = { x: 0, y: 0 };
const PLACES: Point[] = [
  { x: 360, y: 0 },
  { x: 360, y: 120 },
  { x: 360, y: -132 },
  { x: -360, y: 60 },
  { x: 0, y: 240 },
  { x: 48, y: 240 },
  { x: -96, y: -240 },
  { x: 240, y: 300 },
];

function lane(index: number, count: number, isReversed = false): EdgeLane {
  return {
    index,
    count,
    isReversed,
  };
}

/** The lines of a group, each as its own edge draws it: the edges that run b→a are drawn from b. */
function groupLines(place: Point, count: number, reversedAt: number[] = []) {
  return Array.from({ length: count }, (_, index) => {
    const isReversed = reversedAt.includes(index);
    const { source, target } = isReversed ? anchors(place, POINT_A) : anchors(POINT_A, place);
    const drawn = lanePath({ source, target }, lane(index, count, isReversed), {
      cornerRadius: EDGE_CORNER_RADIUS,
    });

    return { isReversed, drawn, source, target };
  });
}

type Leg = readonly [Point, Point];

function legsOf(points: readonly Point[]): Leg[] {
  return points.slice(1).map((point, i) => [points[i]!, point] as const);
}

/** Whether two legs lie on one line and share a stretch. */
function isSharedStretch([first, second]: Leg, [third, fourth]: Leg): boolean {
  const isRow = first.y === second.y && third.y === fourth.y && first.y === third.y;
  const isColumn = first.x === second.x && third.x === fourth.x && first.x === third.x;

  if (!isRow && !isColumn) {
    return false;
  }

  const along = isRow ? 'x' : 'y';
  const shared =
    Math.min(Math.max(first[along], second[along]), Math.max(third[along], fourth[along])) -
    Math.max(Math.min(first[along], second[along]), Math.min(third[along], fourth[along]));

  return shared > 0;
}

function hasSharedStretch(points: readonly Point[], other: readonly Point[]): boolean {
  return legsOf(points).some((leg) =>
    legsOf(other).some((otherLeg) => isSharedStretch(leg, otherLeg)),
  );
}

/** Every unordered pair of the indices below `count`. */
function indexPairs(count: number): [number, number][] {
  return Array.from({ length: count }, (_, i) => i).flatMap((i) =>
    Array.from({ length: count - i - 1 }, (_, offset): [number, number] => [i, i + 1 + offset]),
  );
}

describe('lanePath: the edges of one pair run side by side, a grid step apart (SSD-355)', () => {
  it.each(PLACES.map((place) => [JSON.stringify(place), place] as const))(
    'to %s: two to five lines, in one direction and against each other, never share a stretch',
    (_name, place) => {
      for (const count of [2, 3, 4, 5]) {
        for (const reversedAt of [[], [1], [0, 2]]) {
          const lines = groupLines(place, count, reversedAt);

          for (const [i, index] of indexPairs(count)) {
            expect(
              hasSharedStretch(lines[i]!.drawn!.points, lines[index]!.drawn!.points),
              `${count} lines ${reversedAt}: ${i} and ${index}`,
            ).toBe(false);
          }
        }
      }
    },
  );

  it('moves the first stretch of a line by one grid step per lane, centred on the handle, and keeps its legs right-angled', () => {
    const { source, target } = anchors(POINT_A, { x: 360, y: 120 });
    const ys = [0, 1, 2, 3].map((index) => {
      const drawn = lanePath({ source, target }, lane(index, 4), {
        cornerRadius: EDGE_CORNER_RADIUS,
      })!;
      const points = drawn.points;

      for (let i = 1; i < points.length; i++) {
        expect(points[i]!.x === points[i - 1]!.x || points[i]!.y === points[i - 1]!.y).toBe(true);
      }

      return points[0]!.y - source.y;
    });

    expect(ys).toEqual([-1.5, -0.5, 0.5, 1.5].map((offset) => offset * SNAP_STEP));
  });

  it('keeps the middle line of an odd group on the line the edge had alone, byte for byte (no path of its own)', () => {
    const { source, target } = anchors(POINT_A, { x: 360, y: 120 });
    const drawn = lanePath({ source, target }, lane(1, 3), { cornerRadius: EDGE_CORNER_RADIUS })!;

    expect(drawn.path).toBeNull();
    expect(drawn.points).toEqual(smoothStepCorners(source, target));
  });

  it('draws the lines of the edges that run both ways in different places, with the arrows at their own ends', () => {
    const place = { x: 360, y: 120 };
    const [forward, back] = groupLines(place, 2, [1]);

    expect(forward!.drawn!.points[0]).toEqual(expect.objectContaining({ x: forward!.source.x }));
    expect(back!.drawn!.points[0]!.x).toBe(back!.source.x);
    expect(back!.drawn!.points.at(-1)!.x).toBe(back!.target.x);
    expect(forward!.drawn!.path).not.toBe(back!.drawn!.path);
    expect(hasSharedStretch(forward!.drawn!.points, back!.drawn!.points)).toBe(false);
  });

  function expectLegsOutside(points: readonly Point[], corner: Point, place: Point): void {
    for (const [i, [point, other]] of legsOf(points).entries()) {
      const isAcross =
        Math.max(point.x, other.x) > corner.x && Math.min(point.x, other.x) < corner.x + NODE_WIDTH;
      const isDown =
        Math.max(point.y, other.y) > corner.y &&
        Math.min(point.y, other.y) < corner.y + NODE_HEIGHT;
      const isThrough = isAcross && isDown;

      expect(isThrough, `${JSON.stringify(place)} leg ${i + 1}`).toBe(false);
    }
  }

  it('keeps out of the nodes, leaves the source outwards and enters the target from outside, on every place', () => {
    const heading = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] } as const;

    for (const place of PLACES) {
      for (const line of groupLines(place, 4, [1, 2])) {
        const points = line.drawn!.points;
        const [out, into] = [heading[line.source.side], heading[line.target.side]];
        const first = [
          Math.sign(points[1]!.x - points[0]!.x),
          Math.sign(points[1]!.y - points[0]!.y),
        ];
        const last = points.at(-1)!;
        const before = points.at(-2)!;

        expect(first).toEqual([...out]);
        expect([Math.sign(last.x - before.x), Math.sign(last.y - before.y)]).toEqual([
          0 - into[0],
          0 - into[1],
        ]);

        for (const corner of [POINT_A, place]) {
          expectLegsOutside(points, corner, place);
        }
      }
    }
  });

  it('leaves a line alone when a step would turn one of its legs inside out: it takes the line it had alone', () => {
    // The gap between the handles is 40 px, so each leg next to a handle is 20 px: less than the 24 px
    // the outer line of five is moved
    const { source, target } = anchors(POINT_A, { x: NODE_WIDTH + 52, y: 48 });
    const drawn = lanePath({ source, target }, lane(0, 5), { cornerRadius: EDGE_CORNER_RADIUS });

    expect(drawn.path).toBeNull();
    expect(drawn.points).toEqual(smoothStepCorners(source, target));
  });

  it('does not take the end of a line off the side of its node, however many edges there are', () => {
    const { source, target } = anchors(POINT_A, { x: 360, y: 120 });

    for (const index of [0, 6]) {
      const drawn = lanePath({ source, target }, lane(index, 7), {
        cornerRadius: EDGE_CORNER_RADIUS,
      })!;

      expect(Math.abs(drawn.points[0]!.y - source.y)).toBeLessThan(NODE_HEIGHT / 2);
    }
  });
});

describe('lanePath: the names of the lines of one pair do not cover each other (SSD-355)', () => {
  /** A box as big as the longest name may be wide and as high as a name of one line is. */
  const box = (x: number, y: number) => ({
    left: x - 120,
    right: x + 120,
    top: y - LANE_LABEL_PITCH / 2,
    bottom: y + LANE_LABEL_PITCH / 2,
  });

  function isOverlap(point: ReturnType<typeof box>, other: ReturnType<typeof box>): boolean {
    const isAcross = point.left < other.right && other.left < point.right;
    const isDown = point.top < other.bottom && other.top < point.bottom;

    return isAcross && isDown;
  }

  it.each(PLACES.map((place) => [JSON.stringify(place), place] as const))(
    'to %s: for two to five lines, both ways and one way, no two names overlap',
    (_name, place) => {
      for (const count of [2, 3, 4, 5]) {
        for (const reversedAt of [[], [1], [0, 2]]) {
          const boxes = groupLines(place, count, reversedAt).map(({ drawn }) =>
            box(drawn!.labelX, drawn!.labelY),
          );

          for (const [i, index] of indexPairs(count)) {
            expect(
              isOverlap(boxes[i]!, boxes[index]!),
              `${count} ${reversedAt}: ${i} and ${index}`,
            ).toBe(false);
          }
        }
      }
    },
  );

  it('fits the height of a name of one line: the grid step is not enough for it', () => {
    // 12 px * 1.4 line height + 2 * 4 px padding + 2 px frame
    expect(LANE_LABEL_PITCH).toBeGreaterThanOrEqual(Math.ceil(12 * 1.4) + 2 * 4 + 2);
    expect(LANE_LABEL_PITCH).toBeGreaterThan(SNAP_STEP);
  });
});

describe('lanePath: the names are put apart by their measured heights (SSD-355)', () => {
  const boxAt = (y: number, height: number) => ({ top: y - height / 2, bottom: y + height / 2 });

  function labelYs(place: Point, heights?: number[]): number[] {
    if (heights === undefined || heights.length === 0) {
      return groupLines(place, 3).map(({ drawn }) => drawn!.labelY);
    }

    return Array.from({ length: heights.length }, (_, index) => {
      const { source, target } = anchors(POINT_A, place);

      return lanePath({ source, target }, lane(index, heights.length), {
        cornerRadius: EDGE_CORNER_RADIUS,
        heights,
      }).labelY;
    });
  }

  it.each(PLACES.map((place) => [JSON.stringify(place), place] as const))(
    'to %s: names of 1, 2 and 3 lines, in every order, do not overlap',
    (_name, place) => {
      for (const heights of [
        [27, 44, 60],
        [60, 44, 27],
        [44, 27, 60],
        [60, 27, 44],
      ]) {
        const ys = labelYs(place, heights);
        const boxes = ys.map((y, i) => boxAt(y, heights[i]!));

        for (const [i, index] of indexPairs(3)) {
          const isApartVertically =
            boxes[i]!.bottom <= boxes[index]!.top || boxes[index]!.bottom <= boxes[i]!.top;

          expect(isApartVertically, `${heights} ${i}/${index}`).toBe(true);
        }
      }
    },
  );

  it('puts the names the old step apart when they are of one line, measured or not', () => {
    for (const place of PLACES) {
      const unmeasured = labelYs(place);

      expect(labelYs(place, [27, 27, 27])).toEqual(unmeasured);
      expect(labelYs(place, [0, 0, 0])).toEqual(unmeasured);
      expect(labelYs(place, [1, 20, 27])).toEqual(unmeasured);
    }
  });

  it('keeps the row centred on where the names were: the drift is the same whatever the heights', () => {
    const place = PLACES[1]!;
    const middle = (ys: number[]) => (Math.min(...ys) + Math.max(...ys)) / 2;

    expect(Math.abs(middle(labelYs(place, [60, 60, 60])) - middle(labelYs(place)))).toBeLessThan(2);
  });
});

describe('laneMembers: the edges of the group of an edge (SSD-355)', () => {
  it('lists the ids of the group in the order of the lanes, for each of its edges, and nothing for an edge alone', () => {
    laneAssignments([
      createEdge('e2', 'a', 'b'),
      createEdge('e1', 'b', 'a'),
      createEdge('e3', 'a', 'c'),
    ]);
    expect(laneMembers('e1')).toEqual(['e1', 'e2']);
    expect(laneMembers('e2')).toBe(laneMembers('e1'));
    expect(laneMembers('e3')).toBeUndefined();
  });

  it('keeps the very list while the group is the same, and gives a new one when it is not', () => {
    const first = [createEdge('e1', 'a', 'b'), createEdge('e2', 'a', 'b')];

    laneAssignments(first);
    const kept = laneMembers('e1');

    laneAssignments([...first.map((edge) => ({ ...edge })), createEdge('e9', 'x', 'y')]);
    expect(laneMembers('e1')).toBe(kept);
    laneAssignments([createEdge('e1', 'a', 'b'), createEdge('e3', 'a', 'b')]);
    expect(laneMembers('e1')).toEqual(['e1', 'e3']);
    expect(laneMembers('e2')).toBeUndefined();
  });
});

/** A store of the edges that tells its listeners at every change, as the store of React Flow does. */
function edgesSource(first: In[]) {
  let edges = first;
  const listeners = new Set<(state: { edges: In[] }) => void>();

  return {
    set(next: In[]) {
      edges = next;

      for (const listener of [...listeners]) {
        listener({ edges });
      }
    },
    listeners,
    getState: () => ({ edges }),
    subscribe(listener: (state: { edges: In[] }) => void) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}

describe('laneWatch: readers hear of the lanes, not of every change of the edges (SSD-427)', () => {
  const pair = () => [
    createEdge('e1', 'a', 'b'),
    createEdge('e2', 'a', 'b'),
    createEdge('e3', 'c', 'd'),
  ];

  it('tells a reader when the lanes change, and not when the edges change in what the lanes do not read', () => {
    const source = edgesSource(pair());
    let told = 0;

    laneWatch(source)(() => told++);
    source.set(pair().map((edge) => ({ ...edge, data: { ...edge.data, isMoving: true } })));
    source.set(pair());
    expect(told).toBe(0);
    source.set([...pair(), createEdge('e4', 'c', 'd')]);
    expect(told).toBe(1);
    source.set([
      createEdge('e1', 'a', 'b'),
      createBentEdge('e2', 'a', 'b'),
      createEdge('e3', 'c', 'd'),
    ]);
    expect(told).toBe(2);
  });

  it('has one watch of the store for any number of readers, and drops it with the last of them', () => {
    const source = edgesSource(pair());
    const watch = laneWatch(source);

    expect(laneWatch(source)).toBe(watch);
    const stops = [watch(() => {}), watch(() => {}), watch(() => {})];

    expect(source.listeners.size).toBe(1);
    stops[0]!();
    stops[1]!();
    expect(source.listeners.size).toBe(1);
    stops[2]!();
    expect(source.listeners.size).toBe(0);
    watch(() => {});
    expect(source.listeners.size).toBe(1);
  });

  it('keeps the sheets apart: the watch of one store does not hear the other', () => {
    const one = edgesSource(pair());
    const other = edgesSource(pair());
    let told = 0;

    laneWatch(one)(() => told++);
    expect(laneWatch(other)).not.toBe(laneWatch(one));
    other.set([...pair(), createEdge('e4', 'c', 'd')]);
    expect(told).toBe(0);
  });
});
