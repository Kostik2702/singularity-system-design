import type { Frontier } from '@/canvas/edge-path-frontier';
import type { RouteSearchSpent } from './edge-path';
import type { RouteGrid } from './route-grid';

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

export interface RouteRun {
  readonly grid: RouteGrid;
  readonly attempt: RouteAttempt;
  /** The caller's record of what the searches have left, shared with the other grids of the line. */
  readonly spent: RouteSearchSpent;
  steps: number;
  searches: number;
}

export interface GridSearch {
  readonly grid: RouteGrid;
  readonly closed: ReadonlySet<number>;
  done: Uint8Array;
  queue: Frontier;
}
