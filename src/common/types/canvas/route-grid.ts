import type { SIDE } from '@/common/constants/canvas/side';
import type { LineEnds } from './edge-path';
import type { SheetRect } from './geometry';
import type { Point } from './point';

/** What the lines of a route grid on one axis are made from. */
export interface RouteAxisSource {
  /** Where the source and the target handle are on the axis. */
  ends: readonly [number, number];
  /** Where the bends the line has to pass are on the axis. */
  bends: readonly number[];
  /** What the line has beside it: the two nodes. */
  boxes: readonly [SheetRect, SheetRect];
  /** The borders of a box across the axis. */
  low: typeof SIDE.left | typeof SIDE.top;
  high: typeof SIDE.right | typeof SIDE.bottom;
}

/** What a route grid is laid through: the handles, the bends to pass and the two nodes. */
export interface RouteGridInput extends LineEnds {
  bends: readonly Point[];
  boxes: readonly [SheetRect, SheetRect];
}

/** The lines of a route grid on one axis, and how far each is from the lines the route takes on its own. */
export interface RouteGridAxis {
  lines: number[];
  off: number[];
}

/** The lines of a route grid; a vertex `v` of it is the crossing of `xs[v / ny]` and `ys[v % ny]`. */
export interface RouteGridLines {
  xs: number[];
  ys: number[];
  ny: number;
}

/** What the searches for one line are laid on: the grid, what is open on it and where they have to go. */
export interface RouteGrid extends RouteGridLines {
  offX: number[];
  offY: number[];
  /** The number of vertices. */
  total: number;
  /** A state is (vertex, heading, bends passed): ((passed * total + v) * 4 + d). */
  states: number;
  startState: number;
  start: number;
  goal: number;
  /** The vertices of the bends, in the order to pass them. */
  stops: number[];
  /** `stops` and the goal. */
  aims: number[];
  /** The least length left from each of `aims` to the goal. */
  rest: number[];
  /** The number of bends to pass. */
  last: number;
  /** The heading the line has to enter the target in. */
  arrival: number;
  /** What a move in each direction adds to a vertex. */
  step: readonly [number, number, number, number];
  /** `open[v * 4 + d]`: the move from `v` in direction `d` stays on the grid and out of what is in the way. */
  open: Uint8Array;
  /** More than any coordinate of the grid. */
  beyond: number;
}
