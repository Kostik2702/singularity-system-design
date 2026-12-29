import type { Frontier } from '../../../canvas/edge-path-frontier';
import type { RouteSearchSpent } from './edge-path';
import type { RouteGrid } from './route-grid';

/** What all the searches for one line on one grid share: the grid, the limits and what they have taken. */
export interface RouteRun {
  readonly grid: RouteGrid;
  /** The bodies of the two nodes are in the way. */
  readonly solid: boolean;
  /** The grid has the lanes beside the handles and the bends. */
  readonly lanes: boolean;
  /** The caller's record of what the searches have left, shared with the other grids of the line. */
  readonly spent: RouteSearchSpent;
  /** The most states the searches on this grid may take out of the queue together. */
  readonly most: number;
  steps: number;
  searches: number;
}

/** One search of the grid: the moves closed to it, the states it has followed and the ways it has not. */
export interface GridSearch {
  readonly closed: ReadonlySet<number>;
  done: Uint8Array;
  queue: Frontier;
}
