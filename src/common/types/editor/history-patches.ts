import type { Patch } from 'immer';

/** What a history entry stores in place of a patch list. */
export type HistoryPatch = Patch | PositionRun;

/**
 * A run of position replacements of nodes, kept as `[id, x, y]` rows; `null` = that coordinate was
 * not part of the run. Moving 500 nodes is 1000 Immer patches of ~130 bytes each in the history;
 * as rows it is a fifth of that. A run only ever holds consecutive patches, so replaying the
 * entry applies the same changes in the same order.
 */
export interface PositionRun {
  positions: readonly (readonly [id: string, x: number | null, y: number | null])[];
}

/** One coordinate of a node's layout entry and its new value. */
export interface NodeCoordinate {
  id: string;
  axis: 'x' | 'y';
  value: number;
}
