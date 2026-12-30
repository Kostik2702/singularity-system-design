import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CommandDeps } from '@/common/types/canvas/command-deps';
import type { Point } from '@/common/types/canvas/point';
import type { SelectionDeps } from '@/common/types/canvas/selection-changes';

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

/** The places React Flow reports in one batch of changes, by node id. */
export interface PositionReports {
  /** Of nodes being dragged. */
  streaming: Map<string, Point>;
  /** Of nodes that have settled. */
  reported: Map<string, Point>;
}
