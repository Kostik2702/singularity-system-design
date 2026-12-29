import type { MouseEvent } from 'react';
import type { Point } from './point';

/** The box of an edge's name on the sheet: its middle and its size. */
export interface EdgeLabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WaypointGhostsProps {
  edgeId: string;
  /** The corners of the line as it is drawn, the ends included. */
  points: readonly Point[];
  /** The bends the edge has: a ghost never stands on one of them. */
  waypoints: readonly Point[];
  label: EdgeLabelBox | null;
  /** A ghost was clicked: a bend is to be added at its place. */
  onAdd: (at: Point) => void;
  /** A ghost was double clicked: the bend goes where the click fell, as for a double click on the line. */
  onDoubleClick: (event: MouseEvent) => void;
}

/** One level or upright leg of the line, as the search of a place for its ghost reads it. */
export interface GhostLeg {
  isHorizontal: boolean;
  /** The coordinate all of the leg shares: its `y` when level, else its `x`. */
  cross: number;
  /** Where the leg begins and ends along itself. */
  from: number;
  to: number;
}
