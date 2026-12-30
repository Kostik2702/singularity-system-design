import type {
  BentLine,
  PathAnchor,
  RouteSearchSpent,
  SharedStretches,
} from '@/common/types/canvas/edge-path';
import type { Point } from '@/common/types/canvas/point';
import type { RouteGrid } from '@/common/types/canvas/route-grid';
import type { RouteAttempt, RouteRun } from '@/common/types/canvas/route-search';
import { bodiesOf, boxBehind, isInsideBox } from './edge-path-boxes';
import { pointAt, routeGrid } from './edge-path-grid';
import { separated } from './edge-path-hairpins';
import { DIRECTION_COUNT, simplify } from './edge-path-legs';
import { searchWay } from './edge-path-search';

/** On the small grid a way that is not found soon is mostly not there; with lanes it may take longer. */
const FIRST_SEARCHES = 2;
const MOST_SEARCHES = 16;

const MOST_STEPS_PER_LINE = 3;

/**
 * States all the searches on one grid may take together (a few ms). About 1 line in 1000 with three bends
 * needs more than `MOST_STEPS` on the grid with lanes. See docs/code/canvas-lines.md.
 */
export const MOST_STEPS = 20000;
export const MORE_STEPS = 2 * MOST_STEPS;
export const MOST_LINE_STEPS = MOST_STEPS_PER_LINE * MOST_STEPS;

/**
 * The search does not remember its own way, so a line that runs twice over a piece of the grid is searched
 * again with that piece closed (`untangled`). `null` when there is no line. See docs/code/canvas-lines.md.
 */
export function routed(
  line: BentLine,
  attempt: RouteAttempt,
  spent: RouteSearchSpent,
): Point[] | null {
  const { source, target, waypoints } = line;
  const { isSolid, isBodiesOnly = false } = attempt;
  const bends = bendsToPass(source, target, waypoints);
  const boxes = isBodiesOnly
    ? bodiesOf(source, target)
    : ([boxBehind(source), boxBehind(target)] as const);

  // A bend inside a node cannot be reached from outside it
  if (isSolid && bends.some((bend) => boxes.some((box) => isInsideBox(box, bend)))) {
    return null;
  }

  const grid = routeGrid({ source, target, bends, boxes }, attempt);

  if (grid === null) {
    return null;
  }

  const run: RouteRun = { grid, attempt, spent, steps: 0, searches: 0 };
  const way = untangled(run, new Set());

  if (way === null) {
    // After more than `MOST_STEPS` (a search that stopped at its limit, here or on the grid without
    // lanes) it is not shown that there is no line: the other grids have no more steps to give
    if (isSolid && run.steps > MOST_STEPS) {
      spent.isExhausted = true;
    }

    return null;
  }

  return separated(
    lineOf(grid, way),
    bends,
    // On the grid without the nodes the search ignores them, but a leg that `separated` moves must not
    // be moved into one: the line would then be thrown away for another, with crossings
    isSolid ? boxes : bodiesOf(source, target),
  );
}

/** A bend on a handle or on the bend before it is no stop of its own. */
function bendsToPass(source: PathAnchor, target: PathAnchor, waypoints: readonly Point[]): Point[] {
  const bends: Point[] = [];

  for (const bend of waypoints) {
    const previous = bends[bends.length - 1] ?? source;
    const isSamePoint = (other: Point) => other.x === bend.x && other.y === bend.y;

    if (!isSamePoint(previous) && !isSamePoint(target) && !isSamePoint(source)) {
      bends.push(bend);
    }
  }

  return bends;
}

/** A way that runs twice over a piece of the grid is looked for again with that piece closed. */
function untangled(run: RouteRun, closed: ReadonlySet<number>): number[] | null {
  const { isSolid, hasLanes } = run.attempt;

  run.searches++;

  if (run.searches > (hasLanes ? MOST_SEARCHES : FIRST_SEARCHES)) {
    if (isSolid && hasLanes) {
      run.spent.isExhausted = true;
    }

    return null;
  }

  const way = searchWay(run, closed);

  if (way === null) {
    return null;
  }

  if (isSolid && closed.size === 0) {
    run.spent.plain = lineOf(run.grid, way);
  }

  const shared = sharedStretches(run.grid, way);

  if (shared === null) {
    return way;
  }

  return untangledWithClosed(run, closed, shared);
}

/** The later stretch is closed first, then the earlier. */
function untangledWithClosed(
  run: RouteRun,
  closed: ReadonlySet<number>,
  { earlier, later, moves }: SharedStretches,
): number[] | null {
  for (const stretch of earlier === later ? [later] : [later, earlier]) {
    const more = new Set(closed);

    for (const [from, to, heading] of moves) {
      const opposite = (heading + 2) % DIRECTION_COUNT;

      more.add((stretch * run.grid.total + from) * DIRECTION_COUNT + heading);
      more.add((stretch * run.grid.total + to) * DIRECTION_COUNT + opposite);
    }

    const found = untangled(run, more);

    if (found !== null) {
      return found;
    }
  }

  return null;
}

function lineOf(grid: RouteGrid, way: readonly number[]): Point[] {
  return simplify(
    way.map((state) => pointAt(grid, Math.floor(state / DIRECTION_COUNT) % grid.total)),
  );
}

/** `null` when the way goes along no piece twice. */
function sharedStretches(
  { total, step }: RouteGrid,
  way: readonly number[],
): SharedStretches | null {
  const first = new Map<number, number>();
  let shared: SharedStretches | null = null;

  for (let i = 1; i < way.length; i++) {
    const state = way[i - 1]!;
    const from = Math.floor(state / DIRECTION_COUNT) % total;
    const passed = Math.floor(state / DIRECTION_COUNT / total);
    const heading = way[i]! % DIRECTION_COUNT;
    const to = from + step[heading]!;
    const piece = Math.min(from, to) * total + Math.max(from, to);
    const before = first.get(piece);

    if (before === undefined) {
      first.set(piece, passed);
      continue;
    }

    shared ??= { earlier: before, later: passed, moves: [] };

    if (shared.earlier === before && shared.later === passed) {
      shared.moves.push([from, to, heading]);
    }
  }

  return shared;
}
