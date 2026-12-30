import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';
import type {
  RouteAxisSource,
  RouteGrid,
  RouteGridAxis,
  RouteGridInput,
  RouteGridLines,
} from '@/common/types/canvas/edge-path/route-grid';
import type { RouteAttempt } from '@/common/types/canvas/edge-path/route-search';
import { SIDE } from '@/common/constants/canvas/side';
import { HANDLE_SIZE, SNAP_STEP } from '@/canvas/metrics';
import { isCrossingBox } from './boxes';
import { DX, DY, DIRECTION_COUNT, OUT } from './legs';

/** 2 grid steps round a node and beside a bend: a line the route may turn on, not a leg it must make. */
const STANDOFF = 2 * SNAP_STEP;

/** `null` when both handles are at one vertex of the grid. */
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
  const rowCount = ys.length;
  const total = xs.length * rowCount;
  const xIndex = new Map(xs.map((x, i) => [x, i]));
  const yIndex = new Map(ys.map((y, i) => [y, i]));
  const vertex = (point: Point) => xIndex.get(point.x)! * rowCount + yIndex.get(point.y)!;
  const start = vertex(source);
  const goal = vertex(target);

  if (start === goal) {
    return null;
  }

  const lines: RouteGridLines = { xs, ys, rowCount };
  const stops = bends.map(vertex);
  const aims = [...stops, goal];
  const step = [rowCount, 1, -rowCount, -1] as const;

  return {
    xs,
    ys,
    rowCount,
    offX,
    offY,
    total,
    states: (bends.length + 1) * total * DIRECTION_COUNT,
    startState: start * DIRECTION_COUNT + OUT[source.side],
    start,
    goal,
    stops,
    aims,
    rest: restLengths(lines, aims),
    bendCount: bends.length,
    arrival: (OUT[target.side] + 2) % DIRECTION_COUNT,
    step,
    open: openMoves(lines, step, isSolid ? boxes : null),
    beyond: Math.max(...xs.map(Math.abs), ...ys.map(Math.abs)),
  };
}

export function pointAt({ xs, ys, rowCount }: RouteGridLines, vertex: number): Point {
  return { x: xs[Math.floor(vertex / rowCount)]!, y: ys[vertex % rowCount]! };
}

/** The length of the shortest right-angled way between two vertices. */
export function apart({ xs, ys, rowCount }: RouteGridLines, from: number, to: number): number {
  return (
    Math.abs(xs[Math.floor(from / rowCount)]! - xs[Math.floor(to / rowCount)]!) +
    Math.abs(ys[from % rowCount]! - ys[to % rowCount]!)
  );
}

/**
 * `off` is how far a line is from those the route takes when only the nodes ask: a turn off them is worse,
 * so a bend put on a straight run does not move the corners. See docs/code/canvas-lines.md.
 */
function gridAxis(axis: RouteAxisSource, hasLanes: boolean, isBodiesOnly: boolean): RouteGridAxis {
  const own = ownLines(axis, isBodiesOnly);
  const beside = hasLanes ? laneLines(axis) : [];
  const lines = sortedUnique([...own, ...beside, ...axis.bends]);
  const off = lines.map((line) => Math.min(...own.map((ownLine) => Math.abs(ownLine - line))));

  return { lines, off };
}

function ownLines(axis: RouteAxisSource, isBodiesOnly: boolean): number[] {
  const { ends, boxes, low, high } = axis;
  const narrow = isBodiesOnly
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

// With only the bodies in the way, the line may also run in the gap of less than a ring between a
// handle and the body of the other node, so there is a line halfway across it
function narrowGapLines(values: number[]): number[] {
  return values.flatMap((value, i) =>
    values
      .slice(i + 1)
      .filter((other) => value !== other && Math.abs(value - other) < HANDLE_SIZE)
      .map((other) => (value + other) / 2),
  );
}

/** The two boxes may only share a border on the axis. */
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

/** `walls` are the boxes no move may go through, `null` when nothing is in the way. */
function openMoves(
  grid: RouteGridLines,
  step: RouteGrid['step'],
  walls: readonly SheetRect[] | null,
): Uint8Array {
  const { xs, rowCount } = grid;
  const columnCount = xs.length;
  const total = columnCount * rowCount;
  const open = new Uint8Array(total * DIRECTION_COUNT);

  for (let vertex = 0; vertex < total; vertex++) {
    const column = Math.floor(vertex / rowCount);
    const row = vertex % rowCount;

    for (let heading = 0; heading < DIRECTION_COUNT; heading++) {
      const nextColumn = column + DX[heading]!;
      const nextRow = row + DY[heading]!;

      if (isOffLines(nextColumn, columnCount) || isOffLines(nextRow, rowCount)) {
        continue;
      }

      if (
        walls?.some((box) =>
          isCrossingBox(box, pointAt(grid, vertex), pointAt(grid, vertex + step[heading]!)),
        )
      ) {
        continue;
      }

      open[vertex * DIRECTION_COUNT + heading] = 1;
    }
  }

  return open;
}

function isOffLines(i: number, count: number): boolean {
  return i < 0 || i >= count;
}

// A* estimate, `passed` bends passed: to the next bend, then from bend to bend and on to the target;
// never more than the way really has to go
function restLengths(grid: RouteGridLines, aims: readonly number[]): number[] {
  const rest = aims.map(() => 0);

  for (let index = aims.length - 2; index >= 0; index--) {
    rest[index] = rest[index + 1]! + apart(grid, aims[index]!, aims[index + 1]!);
  }

  return rest;
}
