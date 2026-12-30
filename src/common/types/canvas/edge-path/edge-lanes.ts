import type { Point } from '@/common/types/canvas/point';

/**
 * Automatic edges that join the same two nodes, of any type and direction, run side by side one grid
 * step apart, centred on the line a single edge would have. `index` is the place in the pair by id.
 */
export interface EdgeLane {
  index: number;
  count: number;
  /**
   * The edge runs from the node with the larger id to the one with the smaller: its right hand is the other side of the
   * lanes.
   */
  isReversed: boolean;
}

/** What the lanes need to know about an edge of the sheet (an edge of React Flow fits). */
export interface EdgeLaneInput {
  id: string;
  source: string;
  target: string;
  data?: EdgeLaneData;
}

/** The part of the edges store of React Flow that the lanes read. */
export interface EdgesSource {
  getState(): EdgeLanesState;
  subscribe(listener: (state: EdgeLanesState) => void): () => void;
}

export interface EdgeLaneData {
  waypoints?: unknown;
}

export interface EdgeLanesState {
  edges: readonly EdgeLaneInput[];
}

export type SubscribeToChanges = (listener: () => void) => () => void;

export interface EdgeLanePath {
  /** The SVG path of the shifted line; `null` when the line is the one the edge has alone (draw it as before). */
  path: string | null;
  points: Point[];
  labelX: number;
  labelY: number;
}

/** How the line of a lane is drawn; `heights` of the names of the lanes spread them apart. */
export interface LaneDrawing {
  cornerRadius: number;
  heights?: readonly number[];
}
