import type { Patch } from 'immer';

export type HistoryPatch = Patch | PositionRun;

/**
 * `null`: that coordinate was not in the run. Rows are a fifth the size of Immer patches (500 moved
 * nodes are 1000 patches). Only consecutive patches join a run, so replaying keeps their order.
 */
export interface PositionRun {
  positions: readonly (readonly [id: string, x: number | null, y: number | null])[];
}

export interface NodeCoordinate {
  id: string;
  axis: 'x' | 'y';
  value: number;
}
