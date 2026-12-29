import type { Edge } from '@xyflow/react';
import type { FLOW_EDGE_TYPE, LOOP_EDGE_TYPE } from '@/canvas/flow-edges';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { FacingSides } from './geometry';
import type { Point } from './point';
import type { SpokenNames } from './spoken-names';

export interface SchemaEdgeData extends Record<string, unknown> {
  /** The type key exactly as stored in the file. */
  typeKey: string;
  /** What is written on the line: the edge's name, else the label of its type. */
  label: string;
  /** The bends of the line in the coordinates of the sheet; absent for an edge without any. */
  waypoints?: readonly Point[];
  /**
   * Set while a node at an end of the line is being dragged: the line is drawn without the search round the
   * nodes (flow-edge/use-edge-path.ts). Only on a line with bends. Never in the file or the history: it is made here
   * from `dragged`, which lives in the canvas until the drag ends.
   */
  moving?: true;
}

export type SchemaFlowEdge = Edge<SchemaEdgeData, typeof FLOW_EDGE_TYPE | typeof LOOP_EDGE_TYPE>;

/** Attributes the tests and the e2e suite find an edge by. `data-*` is not in React's SVG attribute types. */
export type EdgeAttributes = NonNullable<Edge['domAttributes']> & Record<`data-${string}`, string>;

/** What the object of an edge depends on: when none of it changed, the object is reused. */
export interface FlowEdgeInputs {
  type: string;
  name: string | undefined;
  from: string;
  to: string;
  /** The names of the two nodes: the spoken name of the edge has them in it. */
  endNames: readonly [string, string];
  selected: boolean;
  /** Where the two ends are: the sides of the line follow them. */
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  /** Follows from the ends, so it is not compared. */
  sides: FacingSides;
  /** The bends the line was made with; `undefined` for none. */
  waypoints: readonly Point[] | undefined;
  /** Whether an end was being dragged: the line is drawn plain then. */
  isMoving: boolean;
}

/** One edge as the converter made it last time. */
export interface FlowEdgeCacheEntry {
  inputs: FlowEdgeInputs;
  flow: SchemaFlowEdge;
}

/** What the converter keeps between its calls. */
export interface FlowEdgesContext {
  readonly spoken: SpokenNames;
  entries: Map<string, FlowEdgeCacheEntry>;
  previous: SchemaFlowEdge[];
}

/** What one call of the converter is given. */
export interface FlowEdgesCall {
  readonly schema: SchemaFile;
  readonly selectedIds: ReadonlySet<string>;
  readonly dragged: ReadonlyMap<string, Point>;
}

/** One call under way: what it was given, the names of the nodes and the entries it has made. */
export interface FlowEdgesPass extends FlowEdgesCall {
  readonly names: ReadonlyMap<string, string>;
  readonly next: Map<string, FlowEdgeCacheEntry>;
}

export type FlowEdgesConverter = (
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged?: ReadonlyMap<string, Point>,
) => SchemaFlowEdge[];
