import { BaseEdge, type EdgeProps } from '@xyflow/react';
import { selfLoopGeometry, type SchemaFlowEdge } from './flow-edges';

/**
 * An edge from a node to itself. React Flow gives it the two connection points (right side to top
 * side, see `toFlowEdges`) and the same label, style and arrow options as to any other edge.
 */
export function SelfLoopEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerStart,
  markerEnd,
  style,
  interactionWidth,
  label,
  labelStyle,
  labelShowBg,
  labelBgStyle,
  labelBgPadding,
  labelBgBorderRadius,
}: EdgeProps<SchemaFlowEdge>) {
  const { path, labelX, labelY } = selfLoopGeometry(
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
  );
  return (
    <BaseEdge
      id={id}
      path={path}
      labelX={labelX}
      labelY={labelY}
      markerStart={markerStart}
      markerEnd={markerEnd}
      style={style}
      interactionWidth={interactionWidth}
      label={label}
      labelStyle={labelStyle}
      labelShowBg={labelShowBg}
      labelBgStyle={labelBgStyle}
      labelBgPadding={labelBgPadding}
      labelBgBorderRadius={labelBgBorderRadius}
    />
  );
}
