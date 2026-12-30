import type { BentLine } from './edge-path';
import type { Point } from './point';

export interface LineSpot {
  along: number;
  point: Point;
}

export interface NearestLegPoint {
  distance: number;
  point: Point;
  leg: number;
}

export interface DrawnBentLine extends BentLine {
  points: readonly Point[];
}

/** `along`: the distance along the line to each corner; `spots`: the bends placed so far. */
export interface LineMarks {
  along: readonly number[];
  spots: readonly LineSpot[];
}

export interface WaypointNudge {
  isLarge: boolean;
}
