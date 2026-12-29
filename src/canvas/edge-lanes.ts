import { middle, parallelPath, type PathAnchor } from './edge-path';
import { NODE_HEIGHT, SNAP_STEP, SPACING_STEP } from './metrics';
import type { Point } from './point';
import { smoothStepCorners } from './xyflow-adapter';

/**
 * Where an automatic edge runs when other automatic edges join the same two nodes (SSD-355): the edges
 * of a pair, whatever their types and whichever way they point, take a lane each, side by side, one grid
 * step apart, centred on the line a single edge would have. The lane is the edge's number in the pair
 * (by id) and the size of the pair.
 */
export interface Lane {
  index: number;
  count: number;
  /** The edge runs from the node with the larger id to the one with the smaller: its right hand is the other side of the lanes. */
  reversed: boolean;
}

/** What the lanes need to know about an edge of the sheet (an edge of React Flow fits). */
export interface LaneInput {
  id: string;
  source: string;
  target: string;
  data?: { waypoints?: unknown };
}

/** An edge the user has put bends in keeps its own line; a loop has no other node to run beside. */
const isAutomatic = (edge: LaneInput): boolean =>
  edge.source !== edge.target &&
  !(Array.isArray(edge.data?.waypoints) && edge.data.waypoints.length > 0);

const before = (a: string, b: string) => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};

let seenEdges: readonly LaneInput[] | null = null;
let seenLanes: ReadonlyMap<string, Lane> = new Map();
let seenMembers: ReadonlyMap<string, readonly string[]> = new Map();

/** Lets go of what the lanes kept: the sheet that built it is gone, and the next one builds its own. */
export function releaseLaneCache(): void {
  seenEdges = null;
  seenLanes = new Map();
  seenMembers = new Map();
}

/** How many edges the kept lanes and groups hold; 0 once the cache is released. */
export function laneCacheSize(): number {
  return (seenEdges?.length ?? 0) + seenLanes.size + seenMembers.size;
}

/** Whether two edges are the same for the lanes: the edges of the sheet are never changed in place. */
const sameForLanes = (a: LaneInput, b: LaneInput) =>
  a === b ||
  (a.id === b.id &&
    a.source === b.source &&
    a.target === b.target &&
    isAutomatic(a) === isAutomatic(b));

/**
 * The lane of every edge that has company: the automatic edges between one pair of nodes (the pair is
 * not ordered), two or more of them. A single automatic edge has no lane and is drawn as it always was.
 * The lanes follow the ids, so they do not depend on the order of the list. The answer is kept: the same
 * list, or one that holds the same ids, ends and bends, gives the same map without a second look, and a
 * lane that did not change stays the same object, so that an edge outside a changed pair is not drawn
 * again.
 */
export function laneAssignments(edges: readonly LaneInput[]): ReadonlyMap<string, Lane> {
  if (edges === seenEdges) {
    return seenLanes;
  }

  const previous = seenEdges;

  seenEdges = edges;

  if (
    previous !== null &&
    previous.length === edges.length &&
    edges.every((edge, i) => sameForLanes(edge, previous[i]!))
  ) {
    return seenLanes;
  }

  const pairs = new Map<string, LaneInput[]>();

  for (const edge of edges) {
    if (!isAutomatic(edge)) {
      continue;
    }

    const [low, high] =
      edge.source < edge.target ? [edge.source, edge.target] : [edge.target, edge.source];
    const pair = `${low}\u0000${high}`;
    const group = pairs.get(pair);

    if (group === undefined) {
      pairs.set(pair, [edge]);
    } else {
      group.push(edge);
    }
  }

  const lanes = new Map<string, Lane>();
  const members = new Map<string, readonly string[]>();

  for (const group of pairs.values()) {
    if (group.length < 2) {
      continue;
    }

    group.sort((a, b) => before(a.id, b.id));
    const ids = group.map((edge) => edge.id);
    const keptIds = seenMembers.get(ids[0]!);
    const sameIds =
      keptIds !== undefined &&
      keptIds.length === ids.length &&
      keptIds.every((id, index) => id === ids[index]);

    group.forEach((edge, index) => {
      members.set(edge.id, sameIds ? keptIds : ids);
      const lane: Lane = { index, count: group.length, reversed: edge.source > edge.target };
      const kept = seenLanes.get(edge.id);
      const same =
        kept?.index === lane.index && kept.count === lane.count && kept.reversed === lane.reversed;

      lanes.set(edge.id, same ? kept : lane);
    });
  }

  seenLanes = lanes;
  seenMembers = members;

  return lanes;
}

/**
 * The ids of the edges of the group the edge is in, in the order of their lanes (the edge's own `index`
 * is its place in the list), for an edge that has a lane. Call it after `laneAssignments` for the same
 * list of edges; the list of a group is the same object while the group does not change.
 */
export function laneMembers(id: string): readonly string[] | undefined {
  return seenMembers.get(id);
}

/** The part of the edges store of React Flow that the lanes read. */
export interface EdgesSource {
  getState(): { edges: readonly LaneInput[] };
  subscribe(listener: (state: { edges: readonly LaneInput[] }) => void): () => void;
}

type Subscribe = (listener: () => void) => () => void;

// one watch per sheet: the sheet of the picture is drawn beside the one being edited, with the same ids
const watches = new WeakMap<object, Subscribe>();

/**
 * A `subscribe` for `useSyncExternalStore` that tells a reader only when the lanes of the sheet change.
 * An edge that subscribed to the store of the edges itself would be asked at every change of any edge,
 * and a drag changes them at every move, 700 times over; here one watch of the store asks once, and the
 * readers hear of it when the lanes (`laneAssignments`) are not the ones they had.
 */
export function laneWatch(source: EdgesSource): Subscribe {
  let kept = watches.get(source);

  if (kept !== undefined) {
    return kept;
  }

  const listeners = new Set<() => void>();
  let stop: (() => void) | null = null;
  let seen: ReadonlyMap<string, Lane> | null = null;

  kept = (listener) => {
    if (listeners.size === 0) {
      seen = laneAssignments(source.getState().edges);
      stop = source.subscribe((state) => {
        const next = laneAssignments(state.edges);

        if (next === seen) {
          return;
        }

        seen = next;

        for (const each of [...listeners]) {
          each();
        }
      });
    }

    listeners.add(listener);

    return () => {
      listeners.delete(listener);

      if (listeners.size === 0) {
        stop?.();
        stop = null;
      }
    };
  };

  watches.set(source, kept);

  return kept;
}

/**
 * The farthest a line is moved off the middle of a side: the end must stay on the side of its node, and
 * the nodes are `NODE_HEIGHT` high on their left and right sides. A group of more than 5 edges does not
 * get farther apart: its outer lines share a lane.
 */
const MOST_SHIFT = NODE_HEIGHT / 2 - SNAP_STEP / 2;

/**
 * How far the line of the edge is moved off the one it would have alone, to its right hand as it runs
 * from source to target, in px; 0 for the middle of an odd group. A step between lanes is `SNAP_STEP`, so
 * a group of an even size is centred with half a step either way: the lines stay a grid step apart and
 * symmetric about the handle, which does not lie on a grid line itself (a node is `NODE_HEIGHT` high).
 */
export function laneShift({ index, count, reversed }: Lane): number {
  const lane = Math.max(-MOST_SHIFT, Math.min(MOST_SHIFT, (index - (count - 1) / 2) * SNAP_STEP));

  if (lane === 0) {
    return 0;
  }

  // the same lines are on the other hand of an edge that runs the other way
  return reversed ? -lane : lane;
}

/**
 * The height a name of one line takes (12 px of text at 1.4 line height, 4 px of padding and a 1 px
 * frame on each side, to a multiple of the 4 px step); the names of one pair are this far apart at least,
 * on the height, whatever their width is. A name of several lines may still reach the next.
 */
export const LANE_LABEL_PITCH = 7 * SPACING_STEP;

/**
 * The height a name of the measured `height` takes in the row of the names of a pair: its own height and
 * 1 px of air, and never less than a name of one line (`LANE_LABEL_PITCH`, which already holds that air).
 * Not measured (`undefined`, or 0 for a name not drawn yet) is taken for a name of one line.
 */
function labelSlot(height: number | undefined): number {
  return Math.max(LANE_LABEL_PITCH, height ? Math.ceil(height) + 1 : 0);
}

/**
 * The line `points` (right-angled, without a turn back) with each leg moved `shift` to its right hand: a
 * parallel of it, so that the corners stay corners and the two ends slide along the sides they are on.
 * `null` when a leg would shrink to nothing or turn inside out, or the line turns back on itself.
 */
export function offsetPolyline(points: readonly Point[], shift: number): Point[] | null {
  const n = points.length;

  if (n < 2) {
    return null;
  }

  const heading: Point[] = [];

  for (let i = 1; i < n; i++) {
    const dx = Math.sign(points[i]!.x - points[i - 1]!.x);
    const dy = Math.sign(points[i]!.y - points[i - 1]!.y);

    if ((dx === 0) === (dy === 0)) {
      return null;
    }

    heading.push({ x: dx, y: dy });
  }

  // the right hand of a leg on the screen, where y runs down: east -> south
  const right = (h: Point): Point => ({ x: -h.y, y: h.x });
  const out: Point[] = [];

  for (let i = 0; i < n; i++) {
    const a = i > 0 ? right(heading[i - 1]!) : { x: 0, y: 0 };
    const b = i < n - 1 ? right(heading[i]!) : { x: 0, y: 0 };

    if (i > 0 && i < n - 1 && a.x === -b.x && a.y === -b.y) {
      return null;
    }

    out.push({ x: points[i]!.x + (a.x + b.x) * shift, y: points[i]!.y + (a.y + b.y) * shift });
  }

  for (let i = 1; i < n; i++) {
    const h = heading[i - 1]!;

    if (
      Math.sign(out[i]!.x - out[i - 1]!.x) !== h.x ||
      Math.sign(out[i]!.y - out[i - 1]!.y) !== h.y
    ) {
      return null;
    }
  }

  return out;
}

export interface LanePath {
  /** The SVG path of the shifted line; `null` when the line is the one the edge has alone (draw it as before). */
  path: string | null;
  /** The corners of the line drawn. */
  points: Point[];
  /** Where the name goes. */
  labelX: number;
  labelY: number;
}

/**
 * The line of an edge that has a lane, and where its name goes: the line React Flow's `smoothstep` draws
 * for the edge alone, moved by `laneShift` (`offsetPolyline`), the way `orthogonalPath` draws a line. A
 * line that cannot be moved (a leg too short, or it would break a rule of `orthogonalPath` that the line
 * kept alone, see `parallelPath`) stays where it was: the lane does without a line of its own.
 *
 * The names of the lines are put apart on the height: the middle of each line by length, from the top
 * down, is moved down as far as it takes for the two boxes to touch (the centres half of the one's
 * height plus half of the other's apart, `labelSlot`), the whole row then moved back so that it is
 * centred on where the names were. `heights` is the measured height of the name of each lane, by lane
 * index; a name not measured takes the place of one line. Every edge of the pair works out the names of
 * all of its lanes the same way, so the names do not depend on which of them is asked.
 */
export function lanePath(
  source: PathAnchor,
  target: PathAnchor,
  lane: Lane,
  cornerRadius: number,
  heights: readonly number[] = [],
): LanePath {
  const base = smoothStepCorners(source, target);
  const shift = laneShift(lane);
  const moved = shift === 0 ? null : offsetPolyline(base, shift);
  const drawn = moved === null ? null : parallelPath(source, target, base, moved, cornerRadius);
  const middles = Array.from({ length: lane.count }, (_, index) => {
    const own = laneShift({ ...lane, index });

    return middle((own === 0 ? null : offsetPolyline(base, own)) ?? base);
  });
  const order = middles
    .map((_, index) => index)
    .sort(
      (a, b) =>
        middles[a]!.labelY - middles[b]!.labelY || middles[a]!.labelX - middles[b]!.labelX || a - b,
    );
  const spread = new Map<number, number>();
  let floor = -Infinity;
  let slot = 0;

  for (const index of order) {
    const own = labelSlot(heights[index]);

    floor = Math.max(middles[index]!.labelY, floor + (slot + own) / 2);
    slot = own;
    spread.set(index, floor);
  }

  const drift = Math.round(
    order.reduce((sum, index) => sum + spread.get(index)! - middles[index]!.labelY, 0) / lane.count,
  );

  return {
    path: drawn?.path ?? null,
    points: drawn?.points ?? base,
    labelX: middles[lane.index]!.labelX,
    labelY: spread.get(lane.index)! - drift,
  };
}
