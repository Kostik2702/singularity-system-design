import type { Position } from '@xyflow/react';
import type { SheetRect } from './geometry';
import type { Point } from './point';

/** A handle of a node: where the line starts or ends, and the side of the node it sits on. */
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
 * What the searches that keep the nodes in the way leave for `orthogonalPath`: whether one of them
 * stopped at its limit and so did not show that there is no such line (`exhausted`; on the grid with
 * lanes also at `MOST_SEARCHES`), and `plain`, the first way the last of them found, before the
 * stretches that run over themselves were looked at again.
 */
export interface RouteSearchSpent {
  exhausted: boolean;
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

/** A line with one leg moved aside: how many hairpins are left in it and how long it is. */
export interface HairpinMoveCandidate {
  line: Point[];
  left: number;
  length: number;
}

/** The two handles a line runs between. */
export interface LineEnds {
  source: PathAnchor;
  target: PathAnchor;
}

/** A line to be drawn through the bends of an edge. */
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

/** The first hairpin of a line, by its two legs, and how many hairpins the line has. */
export interface FirstHairpin {
  legs: readonly [number, number];
  count: number;
}
