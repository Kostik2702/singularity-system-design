import { BaseEdge, type EdgeProps } from '@xyflow/react';
import type { SchemaFlowEdge } from '@/common/types/canvas/flow-conversion/flow-edges';
import { selfLoopGeometry } from '@/canvas/geometry';
import { EdgeLabel } from './edge-label';
import { edgeColor } from './edge-style';

export function SelfLoopEdge({
  id,
  data,
  selected = false,
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerStart,
  markerEnd,
  style,
  interactionWidth,
}: EdgeProps<SchemaFlowEdge>) {
  const { path, labelX, labelY } = selfLoopGeometry(
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
  );

  return (
    <>
      <BaseEdge
        id={id}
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
