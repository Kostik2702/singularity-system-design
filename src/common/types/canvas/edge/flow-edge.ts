import type { EdgeProps } from '@xyflow/react';
import type { MouseEvent } from 'react';
import type { EdgeLane } from '@/common/types/canvas/edge-path/edge-lanes';
import type { SchemaFlowEdge } from '@/common/types/canvas/flow-conversion/flow-edges';
import type { Point } from '@/common/types/canvas/point';
import type { WaypointCommandSender } from '@/common/types/canvas/sheet-context';
import type { EdgeLabelBox } from '@/common/types/canvas/waypoints/waypoint-ghosts';

export type EdgeEnds = Pick<
  EdgeProps<SchemaFlowEdge>,
  'sourceX' | 'sourceY' | 'sourcePosition' | 'targetX' | 'targetY' | 'targetPosition'
>;

export type ShapedEdge = EdgeEnds & Pick<EdgeProps<SchemaFlowEdge>, 'data'>;

export type BendableEdge = ShapedEdge & Pick<EdgeProps<SchemaFlowEdge>, 'id'>;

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
  onMoving: (isMoving: boolean) => void;
}
