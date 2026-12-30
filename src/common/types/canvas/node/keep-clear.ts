import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';

/** The corner of a node of a type centred on a point of the sheet. */
export type NodeCornerAt = (center: Point, typeKey: string) => Point;

/** `room` is where the corner of the node may be. */
export interface NodePlacing {
  height: number;
  room: SheetRect;
}

/** The visible part of the sheet and what lies over it. */
export interface ClearView {
  view: SheetRect;
  stamp: SheetRect | null;
}
