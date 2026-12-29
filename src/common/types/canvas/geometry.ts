import type { Position } from '@xyflow/react';

/** The size of the part of the sheet a picture has to hold, in px of the sheet at 100%. */
export interface SheetBounds {
  width: number;
  height: number;
}

/** The line of an edge from a node to itself, and the middle of its upper stretch, where the name goes. */
export interface SelfLoopGeometry {
  path: string;
  labelX: number;
  labelY: number;
}

/** A rectangle of the sheet, in px of the sheet at 100%. */
export interface SheetRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The sides of two nodes that face each other. */
export interface FacingSides {
  source: Position;
  target: Position;
}
