import { BaseEdge, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import { EdgeLabel } from './edge-label';
import { orthogonalPath } from './edge-path';
import { edgeColor, type SchemaFlowEdge } from './flow-edges';
import { EDGE_CORNER_RADIUS } from './metrics';

/**
 * An edge between two nodes: the path React Flow's `smoothstep` draws, or, when the layout has bends
 * for it, the right-angled line through them (`orthogonalPath`); its name is drawn apart from the line
 * by `EdgeLabel`.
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
  return (
    <>
      <BaseEdge
        path={path}
        markerStart={markerStart}
        markerEnd={markerEnd}
        style={style}
        interactionWidth={interactionWidth}
      />
      <EdgeLabel
        edgeId={id}
        text={data?.label ?? ''}
        x={labelX}
        y={labelY}
        color={edgeColor(selected)}
      />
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
