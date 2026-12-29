import type { SchemaFile } from '../model/schema/schema';
import type { CommandDeps } from './command-deps';
import type { Point } from './point';
import type { SelectionDeps } from './selection-changes';

export interface NodeChangeDeps extends CommandDeps, SelectionDeps {
  getSchema: () => SchemaFile;
  /** Positions of the nodes being dragged; they live in the canvas until the drag ends. */
  getDragged: () => ReadonlyMap<string, Point>;
  setDragged: (
    update: (previous: ReadonlyMap<string, Point>) => ReadonlyMap<string, Point>,
  ) => void;
  /**
   * Hands these nodes to React Flow anew. For a key press it keeps the place it reported, and a node
   * the sheet puts elsewhere would be moved on from there at the next press.
   */
  resync?: (ids: readonly string[]) => void;
}
