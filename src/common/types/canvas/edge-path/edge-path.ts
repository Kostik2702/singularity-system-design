import type { Position } from '@xyflow/react';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';

export interface PathAnchor extends Point {
  /** The values of React Flow's `Position`, as strings, so that `Position.Left` and `'left'` both fit. */
  side: `${Position}`;
}

export interface OrthogonalPath {
  /** The SVG path: `M x y L x y ...`, with a `Q` curve at each right-angled corner when a radius is given. */
  path: string;
  /** The corner points of the polyline, the two ends included, without repeated or collinear points. */
  points: Point[];
  /** The middle of the polyline by length: where the name goes. */
  labelX: number;
  labelY: number;
}

/**
 * `isExhausted`: a search stopped at its limit (also `MOST_SEARCHES` on the grid with lanes), so it did
 * not show that there is no line. `plain`: the first way of the last search, before stretches that
 * run over themselves were looked at again.
 */
export interface RouteSearchSpent {
  isExhausted: boolean;
  plain: Point[] | null;
  /** The states taken out of the queue by all the searches so far. */
  total: number;
}

/** The first two stretches of a way found to run over shared pieces of the grid, and the moves of those pieces. */
export interface SharedStretches {
  earlier: number;
  later: number;
  moves: [number, number, number][];
}

export interface HairpinMoveCandidate {
  line: Point[];
  left: number;
  length: number;
}

export interface LineEnds {
  source: PathAnchor;
  target: PathAnchor;
}

export interface BentLine extends LineEnds {
  waypoints: readonly Point[];
}

/** The line an edge has alone, before it is moved into a lane. */
export interface AloneLine extends LineEnds {
  base: readonly Point[];
}

/** What a line has beside it: the bends it has to pass and the boxes no leg may go through. */
export interface LineSurroundings {
  bends: readonly Point[];
  boxes: readonly SheetRect[];
}

export interface FirstHairpin {
  legs: readonly [number, number];
  count: number;
}
