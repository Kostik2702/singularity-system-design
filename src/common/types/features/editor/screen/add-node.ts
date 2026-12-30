import type { NodeCornerAt } from '@/common/types/canvas/node/keep-clear';
import type { PlacedNode } from '@/common/types/canvas/node/palette-drop';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';

/** The places of one axis of the grid of rows: `origin` is one of them, the rest are `step` apart. */
export interface GridAxis {
  origin: number;
  step: number;
}

export interface RowSearch {
  /** The first node goes here: the rows are walked from it. */
  start: Point;
  typeKey: string;
  /** The visible part of the sheet. */
  view: SheetRect;
  nodes: readonly PlacedNode[];
  /** Where the corner of a node centred on the cell goes. */
  clear(corner: Point): Point;
}

/** The node to add: its type and where its middle is asked to be. */
export interface NewNodeSpot {
  center: Point;
  typeKey: string;
}

/** How the place is chosen; with a `view` the nodes are laid out in rows inside it. */
export interface NewNodePlacing {
  cornerAt?: NodeCornerAt;
  view?: SheetRect | undefined;
}
