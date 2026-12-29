import type { SheetRect } from './geometry';
import type { Point } from './point';

/** The corner of a node of a type centred on a point of the sheet. */
export type NodeCornerAt = (center: Point, typeKey: string) => Point;

/** A node to be put beside something: how high it is and where its corner may be. */
export interface NodePlacing {
  height: number;
  room: SheetRect;
}
