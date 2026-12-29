import type {
  BentLine,
  PathAnchor,
  RouteSearchSpent,
  SharedStretches,
} from '../common/types/canvas/edge-path';
import type { Point } from '../common/types/canvas/point';
import type { RouteGrid } from '../common/types/canvas/route-grid';
import type { RouteAttempt, RouteRun } from '../common/types/canvas/route-search';
import { bodiesOf, boxBehind, inside } from './edge-path-boxes';
import { pointAt, routeGrid } from './edge-path-grid';
import { separated } from './edge-path-hairpins';
import { HEADING_COUNT, simplify } from './edge-path-legs';
import { searchWay } from './edge-path-search';

/**
 * How many searches the way that does not run over itself may take, the first one and the ones after
 * it: on the small grid, where a way that is not found soon is mostly not there, and with the lanes.
 */
const FIRST_SEARCHES = 2;
const MOST_SEARCHES = 16;

/** How many times `MOST_STEPS` the steps for one line may come to. */
const MOST_STEPS_PER_LINE = 3;

/**
 * The states all the searches on one grid may take out of the queue together (a few ms). The grid with
 * lanes may take `MORE_STEPS`: a line that needs more than `MOST_STEPS` there (about 1 in 1000 with
 * three bends put anywhere) is found with the steps the grid without the nodes would have had; when it
 * is still not found, the way found first is drawn (`RouteSearchSpent`), and that grid is not looked at. So the
 * steps for one line never come to more than three times `MOST_STEPS`.
 */
export const MOST_STEPS = 20000;
export const MORE_STEPS = 2 * MOST_STEPS;
export const MOST_LINE_STEPS = MOST_STEPS_PER_LINE * MOST_STEPS;

/**
 * The cheapest line that keeps the rules of `orthogonalPath`, on the grid of the lines through the
 * handles and the bends, `STANDOFF` outside the nodes and halfway between the nodes; with `hasLanes`, also
 * `STANDOFF` beside the handles and the bends and twice `STANDOFF` outside the nodes, for a stretch
 * that has to come back past the way of another (the grid is about six times larger, so it is the
 * second try). A search over (point, heading, bends passed) that goes straight on or turns a right
 * angle, never back. It does not remember its own way, so a line that runs over a piece of the grid
 * twice is looked for again with that piece closed to one of the two stretches (`untangled`).
 * `null` when there is no such line. `isSolid`: the bodies of the two nodes are in the way.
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

  // a bend inside a node cannot be reached from outside it
  if (isSolid && bends.some((bend) => boxes.some((box) => inside(box, bend)))) {
    return null;
  }

  const grid = routeGrid({ source, target, bends, boxes }, attempt);

  if (grid === null) {
    return null;
  }

  const run: RouteRun = { grid, attempt, spent, steps: 0, searches: 0 };
  const way = untangled(run, new Set());

  if (way === null) {
    // after more than `MOST_STEPS` (a search that stopped at its limit, here or on the grid without
    // lanes) it is not shown that there is no line: the other grids have no more steps to give
    if (isSolid && run.steps > MOST_STEPS) {
      spent.exhausted = true;
    }

    return null;
  }

  return separated(
    lineOf(grid, way),
    bends,
    // on the grid without the nodes the search ignores them, but a leg that `separated` moves must not
    // be moved into one: the line would then be thrown away for another, with crossings
    isSolid ? boxes : bodiesOf(source, target),
  );
}

/** The bends the search has to pass: one on a handle or on the bend before it is no stop of its own. */
function bendsToPass(source: PathAnchor, target: PathAnchor, waypoints: readonly Point[]): Point[] {
  const bends: Point[] = [];

  for (const bend of waypoints) {
    const previous = bends[bends.length - 1] ?? source;
    const same = (other: Point) => other.x === bend.x && other.y === bend.y;

    if (!same(previous) && !same(target) && !same(source)) {
      bends.push(bend);
    }
  }

  return bends;
}

/**
 * The cheapest way without the moves in `closed`. When it runs over a piece of the grid twice, the
 * pieces the first two stretches that share one run over again are closed to one of them, the later
 * first, then the earlier, and the way is looked for again; at most `FIRST_SEARCHES` or `MOST_SEARCHES` searches.
 */
function untangled(run: RouteRun, closed: ReadonlySet<number>): number[] | null {
  const { isSolid, hasLanes } = run.attempt;

  run.searches++;

  if (run.searches > (hasLanes ? MOST_SEARCHES : FIRST_SEARCHES)) {
    if (isSolid && hasLanes) {
      run.spent.exhausted = true;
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

/** The search again, with the shared stretches closed for one of the two lines at a time, the later one first. */
function untangledWithClosed(
  run: RouteRun,
  closed: ReadonlySet<number>,
  { earlier, later, moves }: SharedStretches,
): number[] | null {
  for (const stretch of earlier === later ? [later] : [later, earlier]) {
    const more = new Set(closed);

    for (const [from, to, heading] of moves) {
      const opposite = (heading + 2) % HEADING_COUNT;

      more.add((stretch * run.grid.total + from) * HEADING_COUNT + heading);
      more.add((stretch * run.grid.total + to) * HEADING_COUNT + opposite);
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
    way.map((state) => pointAt(grid, Math.floor(state / HEADING_COUNT) % grid.total)),
  );
}

/**
 * The stretch that went along each piece of the grid first, and the moves of the first two stretches
 * found to share pieces; `null` when the way goes along no piece twice.
 */
function sharedStretches(
  { total, step }: RouteGrid,
  way: readonly number[],
): SharedStretches | null {
  const first = new Map<number, number>();
  let shared: SharedStretches | null = null;

  for (let i = 1; i < way.length; i++) {
    const state = way[i - 1]!;
    const from = Math.floor(state / HEADING_COUNT) % total;
    const passed = Math.floor(state / HEADING_COUNT / total);
    const heading = way[i]! % HEADING_COUNT;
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
