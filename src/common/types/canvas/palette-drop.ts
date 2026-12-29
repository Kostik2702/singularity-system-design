import type { EditorSelection } from '../editor/editor-selection';
import type { SchemaFile } from '../model/schema/schema';
import type { CommandDeps } from './command-deps';
import type { NodeCornerAt } from './keep-clear';
import type { Point } from './point';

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
  /** Selects the node that was added. */
  select: (selection: EditorSelection) => void;
  /** Screen (client) coordinates -> canvas coordinates, accounting for pan and zoom. */
  toFlowPosition: (screen: Point) => Point;
  newId: () => string;
  /** The corner of a node of this type centred on a point of the canvas (`placeClear`); defaults to `nodeCornerAt`. */
  cornerAt?: NodeCornerAt;
}
