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
