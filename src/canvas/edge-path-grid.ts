import type { SheetRect } from '../common/types/canvas/geometry';
import type { Point } from '../common/types/canvas/point';
import type {
  RouteAxisSource,
  RouteGrid,
  RouteGridAxis,
  RouteGridInput,
  RouteGridLines,
} from '../common/types/canvas/route-grid';
import type { RouteAttempt } from '../common/types/canvas/route-search';
import { SIDE } from '../common/constants/canvas/side';
import { crosses } from './edge-path-boxes';
import { DX, DY, HEADING_COUNT, OUT } from './edge-path-legs';
import { HANDLE_SIZE, SNAP_STEP } from './metrics';

/**
 * How far outside a node and beside a bend the line may run on its way round them: 2 grid steps. It is
 * a line the route may turn on, not a leg the route must make.
 */
const STANDOFF = 2 * SNAP_STEP;

/**
 * The grid of the lines through the handles and the bends, `STANDOFF` outside the `boxes` and halfway
 * between them, with what the searches on it need; `null` when both handles are at one vertex of it.
 */
export function routeGrid(input: RouteGridInput, attempt: RouteAttempt): RouteGrid | null {
  const { source, target, bends, boxes } = input;
  const { isSolid, hasLanes, isBodiesOnly = false } = attempt;
  const acrossX: RouteAxisSource = {
    ends: [source.x, target.x],
    bends: bends.map((point) => point.x),
    boxes,
    low: SIDE.left,
    high: SIDE.right,
  };
  const acrossY: RouteAxisSource = {
    ends: [source.y, target.y],
    bends: bends.map((point) => point.y),
    boxes,
    low: SIDE.top,
    high: SIDE.bottom,
  };
  const { lines: xs, off: offX } = gridAxis(acrossX, hasLanes, isBodiesOnly);
  const { lines: ys, off: offY } = gridAxis(acrossY, hasLanes, isBodiesOnly);
  const ny = ys.length;
  const total = xs.length * ny;
  const xIndex = new Map(xs.map((x, i) => [x, i]));
  const yIndex = new Map(ys.map((y, i) => [y, i]));
  const vertex = (point: Point) => xIndex.get(point.x)! * ny + yIndex.get(point.y)!;
  const start = vertex(source);
  const goal = vertex(target);

  if (start === goal) {
    return null;
  }

  const lines: RouteGridLines = { xs, ys, ny };
  const stops = bends.map(vertex);
  const aims = [...stops, goal];
  const step = [ny, 1, -ny, -1] as const;

  return {
    xs,
    ys,
    ny,
    offX,
    offY,
    total,
    states: (bends.length + 1) * total * HEADING_COUNT,
    startState: start * HEADING_COUNT + OUT[source.side],
    start,
    goal,
    stops,
    aims,
    rest: restLengths(lines, aims),
    last: bends.length,
    arrival: (OUT[target.side] + 2) % HEADING_COUNT,
    step,
    open: openMoves(lines, step, isSolid ? boxes : null),
    beyond: Math.max(...xs.map(Math.abs), ...ys.map(Math.abs)),
  };
}

export function pointAt({ xs, ys, ny }: RouteGridLines, vertex: number): Point {
  return { x: xs[Math.floor(vertex / ny)]!, y: ys[vertex % ny]! };
}

/** The length of the shortest right-angled way between two vertices. */
export function apart({ xs, ys, ny }: RouteGridLines, from: number, to: number): number {
  return (
    Math.abs(xs[Math.floor(from / ny)]! - xs[Math.floor(to / ny)]!) +
    Math.abs(ys[from % ny]! - ys[to % ny]!)
  );
}

/**
 * The lines of the grid across one axis; with `lanes`, also `STANDOFF` beside the handles and the bends
 * and twice `STANDOFF` outside the nodes. `off` is measured from the lines the route takes when nothing
 * but the nodes asks for another: a turn off them is worse than one on them, so that a bend put on a
 * straight run does not move the corners of the line.
 */
function gridAxis(axis: RouteAxisSource, lanes: boolean, bodiesOnly: boolean): RouteGridAxis {
  const own = ownLines(axis, bodiesOnly);
  const beside = lanes ? laneLines(axis) : [];
  const lines = sortedUnique([...own, ...beside, ...axis.bends]);
  const off = lines.map((line) => Math.min(...own.map((ownLine) => Math.abs(ownLine - line))));

  return { lines, off };
}

function ownLines(axis: RouteAxisSource, bodiesOnly: boolean): number[] {
  const { ends, boxes, low, high } = axis;
  const narrow = bodiesOnly
    ? narrowGapLines([...ends, ...boxes.flatMap((box) => [box[low], box[high]])])
    : [];

  return [
    ...ends,
    ...boxes.flatMap((box) => [box[low] - STANDOFF, box[high] + STANDOFF]),
    ...between(axis),
    ...narrow,
  ];
}

function laneLines({ ends, bends, boxes, low, high }: RouteAxisSource): number[] {
  return [...ends, ...bends]
    .flatMap((at) => [at - STANDOFF, at + STANDOFF])
    .concat(boxes.flatMap((box) => [box[low] - 2 * STANDOFF, box[high] + 2 * STANDOFF]));
}

// with only the bodies in the way, the line may also run in the gap of less than a ring between a
// handle and the body of the other node, so there is a line halfway across it
function narrowGapLines(values: number[]): number[] {
  return values.flatMap((value, i) =>
    values
      .slice(i + 1)
      .filter((other) => value !== other && Math.abs(value - other) < HANDLE_SIZE)
      .map((other) => (value + other) / 2),
  );
}

/** The middle line of the gap between two boxes on one axis, when they do not overlap on it (it may be the border they share). */
function between({ boxes, low, high }: RouteAxisSource): number[] {
  const [first, second] = boxes;

  if (second[low] >= first[high]) {
    return [(first[high] + second[low]) / 2];
  }

  if (first[low] >= second[high]) {
    return [(second[high] + first[low]) / 2];
  }

  return [];
}

function sortedUnique(values: number[]): number[] {
  return [...new Set(values)].sort((one, other) => one - other);
}

/** `RouteGrid.open`; `walls` are the boxes no move may go through, `null` when nothing is in the way. */
function openMoves(
  grid: RouteGridLines,
  step: RouteGrid['step'],
  walls: readonly SheetRect[] | null,
): Uint8Array {
  const { xs, ny } = grid;
  const nx = xs.length;
  const total = nx * ny;
  const open = new Uint8Array(total * HEADING_COUNT);

  for (let vertex = 0; vertex < total; vertex++) {
    const ix = Math.floor(vertex / ny);
    const iy = vertex % ny;

    for (let heading = 0; heading < HEADING_COUNT; heading++) {
      const jx = ix + DX[heading]!;
      const jy = iy + DY[heading]!;

      if (isOffLines(jx, nx) || isOffLines(jy, ny)) {
        continue;
      }

      if (
        walls?.some((box) =>
          crosses(box, pointAt(grid, vertex), pointAt(grid, vertex + step[heading]!)),
        )
      ) {
        continue;
      }

      open[vertex * HEADING_COUNT + heading] = 1;
    }
  }

  return open;
}

/** Whether there is no line number `i` among `count` of them. */
function isOffLines(i: number, count: number): boolean {
  return i < 0 || i >= count;
}

// the least length left from a vertex, `passed` bends passed: to the next bend, then from bend to bend
// and on to the target (A*: never more than the way really has to go)
function restLengths(grid: RouteGridLines, aims: readonly number[]): number[] {
  const rest = aims.map(() => 0);

  for (let index = aims.length - 2; index >= 0; index--) {
    rest[index] = rest[index + 1]! + apart(grid, aims[index]!, aims[index + 1]!);
  }

  return rest;
}
