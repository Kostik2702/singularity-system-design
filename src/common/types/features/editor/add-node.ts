import type { PlacedNode } from '@/common/types/canvas/palette-drop';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';

/** The places of one axis of the grid of rows: `origin` is one of them, the rest are `step` apart. */
export interface GridAxis {
  origin: number;
  step: number;
}

/** What the search of a free cell in the rows of the view is told. */
export interface RowSearch {
  /** Where the first node goes: the rows are walked from it. */
  start: Point;
  typeKey: string;
  /** The visible part of the sheet. */
  view: SheetRect;
  nodes: readonly PlacedNode[];
  /** Where the corner of a node centred on the cell goes. */
  clear(corner: Point): Point;
}
