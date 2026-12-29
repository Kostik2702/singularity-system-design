import type { EdgeProps } from '@xyflow/react';
import type { MouseEvent } from 'react';
import type { EdgeLane } from './edge-lanes';
import type { SchemaFlowEdge } from './flow-edges';
import type { Point } from './point';
import type { WaypointCommandSender } from './sheet-context';
import type { EdgeLabelBox } from './waypoint-ghosts';

/** Where the two ends of an edge are and which sides of their nodes they leave from. */
export type EdgeEnds = Pick<
  EdgeProps<SchemaFlowEdge>,
  'sourceX' | 'sourceY' | 'sourcePosition' | 'targetX' | 'targetY' | 'targetPosition'
>;

/** An edge as far as its line goes: its ends and its bends. */
export type ShapedEdge = EdgeEnds & Pick<EdgeProps<SchemaFlowEdge>, 'data'>;

/** What a new bend is added to. */
export type BendableEdge = ShapedEdge & Pick<EdgeProps<SchemaFlowEdge>, 'id'>;

/** What the line of an edge depends on besides the edge itself. */
export interface EdgeLineShape {
  lane: EdgeLane | undefined;
  /** The heights of the names of the group of the lane, as `parseHeights` reads them. */
  nameHeights: string;
}

export type LabelSize = Pick<EdgeLabelBox, 'width' | 'height'>;

export interface EdgeBendsProps {
  edgeId: string;
  /** The corners of the line as it is drawn, the ends included. */
  points: readonly Point[];
  bends: readonly Point[] | undefined;
  label: EdgeLabelBox | null;
  send: WaypointCommandSender;
  onAdd: (at: Point) => void;
  onDoubleClick: (event: MouseEvent) => void;
  onMoving: (moving: boolean) => void;
}
