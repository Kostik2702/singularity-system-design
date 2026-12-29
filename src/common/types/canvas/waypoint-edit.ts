import type { BentLine } from './edge-path';
import type { Point } from './point';

/** A point of a line and how far along the line it is. */
export interface LineSpot {
  along: number;
  point: Point;
}

/** The point of a line nearest to another point: how far it is and on which leg. */
export interface NearestLegPoint {
  distance: number;
  point: Point;
  leg: number;
}

/** The bends of an edge and the corners of the line drawn through them. */
export interface DrawnBentLine extends BentLine {
  points: readonly Point[];
}

/** What is known along a line being pinned: how far each corner is and where the bends are so far. */
export interface LineMarks {
  along: readonly number[];
  spots: readonly LineSpot[];
}
