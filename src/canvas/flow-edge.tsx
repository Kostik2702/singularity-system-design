import { BaseEdge, getSmoothStepPath, useReactFlow, type EdgeProps } from '@xyflow/react';
import { useContext, useMemo, useState, type MouseEvent } from 'react';
import { EdgeLabel } from './edge-label';
import { orthogonalPath, plainPath, type PathAnchor } from './edge-path';
import { edgeColor } from './edge-style';
import type { SchemaFlowEdge } from './flow-edges';
import type { Point } from './point';
import { EDGE_CORNER_RADIUS } from './metrics';
import { HandlesContext, WaypointCommandContext } from './sheet-context';
import { insertedWaypoints } from './waypoint-edit';
import { WaypointHandles } from './waypoint-handles';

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
  const source: PathAnchor = { x: sourceX, y: sourceY, side: sourcePosition };
  const target: PathAnchor = { x: targetX, y: targetY, side: targetPosition };
  // A line that has to be looked for round the nodes takes up to a few ms, and a drag asks for one at every
  // move. While a bend of this line (`handleMoving`) or a node at its end (`data.moving`) is being dragged,
  // it is drawn plain, as it was drawn before there was a search; when the drag ends it is looked for once.
  const [handleMoving, setHandleMoving] = useState(false);
  const plain = handleMoving || data?.moving === true;
  const [path, labelX, labelY] = useMemo(() => {
    if (bends === undefined || bends.length === 0) {
      return getSmoothStepPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
        borderRadius: EDGE_CORNER_RADIUS,
      });
    }
    return bent(
      { x: sourceX, y: sourceY, side: sourcePosition },
      { x: targetX, y: targetY, side: targetPosition },
      bends,
      plain,
    );
  }, [sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, bends, plain]);
  const addBend = (event: MouseEvent) => {
    if (send === null) return;
    const next = insertedWaypoints(
      source,
      target,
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
        <WaypointHandles edgeId={id} waypoints={bends} send={send} onMoving={setHandleMoving} />
      )}
    </>
  );
}

function bent(
  source: PathAnchor,
  target: PathAnchor,
  bends: readonly Point[],
  plain: boolean,
): [string, number, number] {
  const draw = plain ? plainPath : orthogonalPath;
  const { path, labelX, labelY } = draw(source, target, bends, EDGE_CORNER_RADIUS);
  return [path, labelX, labelY];
}
