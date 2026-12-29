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
