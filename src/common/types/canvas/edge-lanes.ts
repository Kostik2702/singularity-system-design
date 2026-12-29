import type { Point } from './point';

/**
 * Where an automatic edge runs when other automatic edges join the same two nodes (SSD-355): the edges
 * of a pair, whatever their types and whichever way they point, take a lane each, side by side, one grid
 * step apart, centred on the line a single edge would have. The lane is the edge's number in the pair
 * (by id) and the size of the pair.
 */
export interface EdgeLane {
  index: number;
  count: number;
  /** The edge runs from the node with the larger id to the one with the smaller: its right hand is the other side of the lanes. */
  reversed: boolean;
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
  /** The corners of the line drawn. */
  points: Point[];
  /** Where the name goes. */
  labelX: number;
  labelY: number;
}
