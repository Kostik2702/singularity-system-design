import { BaseEdge, type EdgeProps } from '@xyflow/react';
import { useContext } from 'react';
import type { SchemaFlowEdge } from '@/common/types/canvas/flow-edges';
import type { LabelSize } from '@/common/types/canvas/flow-edge';
import type { EdgeLabelBox } from '@/common/types/canvas/waypoint-ghosts';
import { EdgeLabel } from '@/canvas/edge-label';
import { edgeColor } from '@/canvas/edge-style';
import { HandlesContext, WaypointCommandContext } from '@/canvas/sheet-context';
import { EdgeBends } from './edge-bends';
import { useBendAdding } from './use-bend-adding';
import { useEdgePath } from './use-edge-path';
import { useLabelSize } from './use-label-size';
import { useParallelLane } from './use-parallel-lane';

/**
 * An edge between two nodes: the path React Flow's `smoothstep` draws, or, when the layout has bends
 * for it, the right-angled line through them (`orthogonalPath`); its name is drawn apart from the line
 * by `EdgeLabel`. An edge without bends that shares its two nodes with other such edges, of any type
 * and either way, runs in a lane of its own beside them (`edge-lanes.ts`), and so does its name. The
 * selected edge shows a handle at each bend (`WaypointHandles`) and a ghost on each leg
 * (`WaypointGhosts`); a click on a ghost, or a double click on its line or its name, adds a bend there.
 */
export function FlowEdge(props: EdgeProps<SchemaFlowEdge>) {
  const { id, data, selected = false, markerStart, markerEnd, style, interactionWidth } = props;
  const canShowHandles = useContext(HandlesContext);
  const send = useContext(WaypointCommandContext);
  const { addBendAt, addBend } = useBendAdding(props, send);
  const isEditable = canShowHandles && send !== null;
  const text = data?.label ?? '';
  const hasName = text !== '';
  const { lane, members, heights, nameHeights } = useParallelLane(id, hasName);
  const { line, bends, onMoving } = useEdgePath(props, { lane, nameHeights });
  const [path, labelX, labelY, corners] = line;
  const [labelSize, onLabelSize] = useLabelSize(heights, id);
  const label = labelBoxOf(hasName ? labelSize : null, labelX, labelY);
  const handleDoubleClick = isEditable ? addBend : undefined;

  return (
    <>
      <g onDoubleClick={handleDoubleClick}>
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
        text={text}
        x={labelX}
        y={labelY}
        color={edgeColor(selected)}
        onSize={onLabelSize}
        watch={selected || members !== undefined}
        onDoubleClick={handleDoubleClick}
      />
      {isEditable && selected && (
        <EdgeBends
          edgeId={id}
          points={corners}
          bends={bends}
          label={label}
          send={send}
          onAdd={addBendAt}
          onDoubleClick={addBend}
          onMoving={onMoving}
        />
      )}
    </>
  );
}

/** The box of the name on the sheet; null without a measured name. */
function labelBoxOf(size: LabelSize | null, x: number, y: number): EdgeLabelBox | null {
  return size === null ? null : { x, y, ...size };
}
