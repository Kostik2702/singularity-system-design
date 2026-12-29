import { useReactFlow } from '@xyflow/react';
import type { MouseEvent } from 'react';
import { SCHEMA_COMMAND } from '../../common/constants/editor/schema-command';
import type { PathAnchor } from '../../common/types/canvas/edge-path';
import type { BendableEdge } from '../../common/types/canvas/flow-edge';
import type { Point } from '../../common/types/canvas/point';
import type { WaypointCommandSender } from '../../common/types/canvas/sheet-context';
import { insertedWaypoints } from '../waypoint-edit';

/** Adds a bend to an edge at a point of the sheet or where a mouse event fell; nothing without `send`. */
export function useBendAdding(edge: BendableEdge, send: WaypointCommandSender | null) {
  const { screenToFlowPosition } = useReactFlow();
  const addBendAt = (at: Point) => {
    if (send === null) {
      return;
    }

    const source: PathAnchor = { x: edge.sourceX, y: edge.sourceY, side: edge.sourcePosition };
    const target: PathAnchor = { x: edge.targetX, y: edge.targetY, side: edge.targetPosition };
    const next = insertedWaypoints(source, target, edge.data?.waypoints ?? [], at);

    if (next !== null) {
      send({ type: SCHEMA_COMMAND.setEdgeWaypoints, id: edge.id, waypoints: next });
    }
  };

  const addBend = (event: MouseEvent) =>
    addBendAt(screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }));

  return { addBendAt, addBend };
}
