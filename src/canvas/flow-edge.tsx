import { BaseEdge, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import { EdgeLabel } from './edge-label';
import { edgeColor, type SchemaFlowEdge } from './flow-edges';

/**
 * An edge between two nodes: the path React Flow's `smoothstep` draws, with its name drawn apart
 * from the line by `EdgeLabel`.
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
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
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
        layer={data?.labelLayer ?? 0}
      />
    </>
  );
}
