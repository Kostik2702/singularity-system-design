import { BaseEdge, type EdgeProps } from '@xyflow/react';
import type { SchemaFlowEdge } from '../common/types/canvas/flow-edges';
import { EdgeLabel } from './edge-label';
import { edgeColor } from './edge-style';
import { selfLoopGeometry } from './geometry';

/**
 * An edge from a node to itself. React Flow gives it the two connection points (right side to top
 * side, see `buildFlowEdge` in flow-edges.ts) and the same style and arrow options as to any other edge; its name is
 * drawn by `EdgeLabel`, over the middle of the upper stretch.
 */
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
