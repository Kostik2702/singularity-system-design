import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CommandDeps } from '@/common/types/canvas/command-deps';
import type { Point } from '@/common/types/canvas/point';
import type { NodeCornerAt } from './keep-clear';

/** The part of a drag event the drop logic reads; React's DragEvent fits it. */
export interface DragEventLike {
  dataTransfer: Pick<DataTransfer, 'getData' | 'types'> | null;
  clientX: number;
  clientY: number;
  preventDefault: () => void;
}

/** A node that stands on the sheet: its type (the height depends on it) and its top-left corner. */
export interface PlacedNode {
  typeKey: string;
  position: Point;
}

export interface DropDeps extends CommandDeps {
  getSchema: () => SchemaFile;
  select: (selection: EditorSelection) => void;
  /** Screen (client) coordinates -> canvas coordinates, accounting for pan and zoom. */
  toFlowPosition: (screen: Point) => Point;
  newId: () => string;
  /** The corner of a node of this type centred on a point of the canvas (`placeClear`); defaults to `nodeCornerAt`. */
  cornerAt?: NodeCornerAt;
}

export interface CornerSearch {
  readonly wanted: Point;
  /** The corners the nodes stand on, as `x,y`. */
  readonly occupied: ReadonlySet<string>;
  readonly clear: (corner: Point) => Point;
  /** The place for the wanted corner: every way of the search starts at it. */
  readonly first: Point;
  /** Whether the way down and to the right has come to the sheet's limit. */
  isLimitReached: boolean;
}

export interface RingWalk {
  readonly step: number;
  /** The sign of the roomier side on each axis. */
  readonly toward: Point;
  readonly place: (corner: Point) => Point;
}

/** What the corner of a new node keeps off; `clear` moves a corner into what is seen. */
export interface CornerSurroundings {
  nodes: readonly PlacedNode[];
  clear?: (corner: Point) => Point;
}
