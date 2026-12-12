import { BaseEdge, getSmoothStepPath, useReactFlow, type EdgeProps } from '@xyflow/react';
import { useCallback, useContext, useMemo, useState, type MouseEvent } from 'react';
import { EdgeLabel } from './edge-label';
import { smoothStepCorners } from './xyflow-adapter';
import { orthogonalPath, plainPath, type PathAnchor } from './edge-path';
import { edgeColor } from './edge-style';
import type { SchemaFlowEdge } from './flow-edges';
import type { Point } from './point';
import { EDGE_CORNER_RADIUS } from './metrics';
import { HandlesContext, WaypointCommandContext } from './sheet-context';
import { insertedWaypoints } from './waypoint-edit';
import { WaypointGhosts, type LabelBox } from './waypoint-ghosts';
import { WaypointHandles } from './waypoint-handles';

/**
 * An edge between two nodes: the path React Flow's `smoothstep` draws, or, when the layout has bends
 * for it, the right-angled line through them (`orthogonalPath`); its name is drawn apart from the line
 * by `EdgeLabel`. The selected edge shows a handle at each bend (`WaypointHandles`) and a ghost on each leg
 * (`WaypointGhosts`); a click on a ghost, or a double click on its line or its name, adds a bend there.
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
  const [path, labelX, labelY, corners] = useMemo(() => {
    const from: PathAnchor = { x: sourceX, y: sourceY, side: sourcePosition };
    const to: PathAnchor = { x: targetX, y: targetY, side: targetPosition };
    if (bends === undefined || bends.length === 0) {
      const [d, x, y] = getSmoothStepPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
        borderRadius: EDGE_CORNER_RADIUS,
      });
      return [d, x, y, smoothStepCorners(from, to)] as const;
    }
    return bent(from, to, bends, plain);
  }, [sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, bends, plain]);
  // the size of the box of the name, to keep the ghosts of bends from standing under it
  const [labelSize, setLabelSize] = useState<{ width: number; height: number } | null>(null);
  const onLabelSize = useCallback((width: number, height: number) => {
    setLabelSize((prev) =>
      prev?.width === width && prev.height === height ? prev : { width, height },
    );
  }, []);
  const addBendAt = (at: Point) => {
    if (send === null) return;
    const next = insertedWaypoints(source, target, bends ?? [], at);
    if (next !== null) send({ type: 'setEdgeWaypoints', id, waypoints: next });
  };
  const addBend = (event: MouseEvent) =>
    addBendAt(screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }));
  const label: LabelBox | null =
    labelSize === null || (data?.label ?? '') === ''
      ? null
      : { x: labelX, y: labelY, ...labelSize };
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
        onSize={onLabelSize}
        onDoubleClick={editable ? addBend : undefined}
      />
      {/* the ghosts first, so that a handle is over a ghost whose area of click it shares */}
      {editable && selected && (
        <WaypointGhosts
          edgeId={id}
          points={corners}
          waypoints={bends ?? []}
          label={label}
          onAdd={addBendAt}
          onDoubleClick={addBend}
        />
      )}
      {editable && selected && bends !== undefined && (
        <WaypointHandles edgeId={id} waypoints={bends} send={send} onMoving={setHandleMoving} />
      )}
    </>
  );
}

function bent(source: PathAnchor, target: PathAnchor, bends: readonly Point[], plain: boolean) {
  const draw = plain ? plainPath : orthogonalPath;
  const { path, labelX, labelY, points } = draw(source, target, bends, EDGE_CORNER_RADIUS);
  return [path, labelX, labelY, points] as const;
}
