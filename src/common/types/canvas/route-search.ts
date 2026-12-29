import type { Frontier } from '../../../canvas/edge-path-frontier';
import type { RouteSearchSpent } from './edge-path';
import type { RouteGrid } from './route-grid';

/** How one grid of a line is laid and searched. */
export interface RouteAttempt {
  /** The bodies of the two nodes are in the way. */
  readonly isSolid: boolean;
  /** The grid has the lanes beside the handles and the bends. */
  readonly hasLanes: boolean;
  /** The most states the searches on this grid may take out of the queue together. */
  readonly most: number;
  /** The rings of the handles are not in the way, only the bodies of the nodes. */
  readonly isBodiesOnly?: boolean;
}

/** What all the searches for one line on one grid share: the grid, the limits and what they have taken. */
export interface RouteRun {
  readonly grid: RouteGrid;
  readonly attempt: RouteAttempt;
  /** The caller's record of what the searches have left, shared with the other grids of the line. */
  readonly spent: RouteSearchSpent;
  steps: number;
  searches: number;
}

/** One search of the grid: the moves closed to it, the states it has followed and the ways it has not. */
export interface GridSearch {
  readonly grid: RouteGrid;
  readonly closed: ReadonlySet<number>;
  done: Uint8Array;
  queue: Frontier;
}
