import { BaseEdge, getSmoothStepPath, useReactFlow, type EdgeProps } from '@xyflow/react';
import { useContext, type MouseEvent } from 'react';
import { EdgeLabel } from './edge-label';
import { orthogonalPath } from './edge-path';
import { edgeColor, type SchemaFlowEdge } from './flow-edges';
import { EDGE_CORNER_RADIUS } from './metrics';
import { HandlesContext } from './schema-node';
import { insertedWaypoints } from './waypoint-edit';
import { WaypointCommandContext, WaypointHandles } from './waypoint-handles';

/**
 * An edge between two nodes: the path React Flow's `smoothstep` draws, or, when the layout has bends
 * for it, the right-angled line through them (`orthogonalPath`); its name is drawn apart from the line
 * by `EdgeLabel`. The selected edge shows a handle at each bend (`WaypointHandles`), and a double click
 * on its line adds a bend there.
 */
export function FlowEdge({
  id,
  data,
  selected = false,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  markerStart,
  markerEnd,
  style,
  interactionWidth,
}: EdgeProps<SchemaFlowEdge>) {
  const showHandles = useContext(HandlesContext);
  const send = useContext(WaypointCommandContext);
  const { screenToFlowPosition } = useReactFlow();
  const editable = showHandles && send !== null;
  const bends = data?.waypoints;
  const [path, labelX, labelY] =
    bends !== undefined && bends.length > 0
      ? bent(sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, bends)
      : getSmoothStepPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
          borderRadius: EDGE_CORNER_RADIUS,
        });
  const addBend = (event: MouseEvent) => {
    if (send === null) return;
    const next = insertedWaypoints(
      { x: sourceX, y: sourceY, side: sourcePosition },
      { x: targetX, y: targetY, side: targetPosition },
      bends ?? [],
      screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }),
    );
    if (next !== null) send({ type: 'setEdgeWaypoints', id, waypoints: next });
  };
  return (
    <>
      <g onDoubleClick={editable ? addBend : undefined}>
        <BaseEdge
          path={path}
          markerStart={markerStart}
          markerEnd={markerEnd}
          style={style}
          interactionWidth={interactionWidth}
        />
      </g>
      <EdgeLabel
        edgeId={id}
        text={data?.label ?? ''}
        x={labelX}
        y={labelY}
        color={edgeColor(selected)}
      />
      {editable && selected && bends !== undefined && (
        <WaypointHandles edgeId={id} waypoints={bends} send={send} />
      )}
    </>
  );
}

function bent(
  sourceX: number,
  sourceY: number,
  sourcePosition: string,
  targetX: number,
  targetY: number,
  targetPosition: string,
  bends: readonly { x: number; y: number }[],
): [string, number, number] {
  const { path, labelX, labelY } = orthogonalPath(
    { x: sourceX, y: sourceY, side: sourcePosition },
    { x: targetX, y: targetY, side: targetPosition },
    bends,
    EDGE_CORNER_RADIUS,
  );
  return [path, labelX, labelY];
}
