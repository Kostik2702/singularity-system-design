import {
  BaseEdge,
  getSmoothStepPath,
  useReactFlow,
  useReactFlowStoreApi,
  type EdgeProps,
} from '@xyflow/react';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from 'react';
import { SCHEMA_COMMAND } from '../common/constants/editor/schema-command';
import type { EdgeLane } from '../common/types/canvas/edge-lanes';
import type { PathAnchor } from '../common/types/canvas/edge-path';
import type { SchemaFlowEdge } from '../common/types/canvas/flow-edges';
import type { Point } from '../common/types/canvas/point';
import type { EdgeLabelBox } from '../common/types/canvas/waypoint-ghosts';
import { EdgeLabel } from './edge-label';
import { labelHeightsOf, parseHeights, useLabelHeights } from './edge-label-sizes';
import { laneAssignments, laneMembers, lanePath, laneWatch } from './edge-lanes';
import { smoothStepCorners } from './xyflow-adapter';
import { orthogonalPath, plainPath } from './edge-path';
import { edgeColor } from './edge-style';
import { EDGE_CORNER_RADIUS } from './metrics';
import { HandlesContext, WaypointCommandContext } from './sheet-context';
import { insertedWaypoints } from './waypoint-edit';
import { WaypointGhosts } from './waypoint-ghosts';
import { WaypointHandles } from './waypoint-handles';

/**
 * An edge between two nodes: the path React Flow's `smoothstep` draws, or, when the layout has bends
 * for it, the right-angled line through them (`orthogonalPath`); its name is drawn apart from the line
 * by `EdgeLabel`. An edge without bends that shares its two nodes with other such edges, of any type
 * and either way, runs in a lane of its own beside them (`edge-lanes.ts`), and so does its name. The
 * selected edge shows a handle at each bend (`WaypointHandles`) and a ghost on each leg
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
  // the lane is worked out once for the set of edges (`laneAssignments` keeps its answer), not by each edge,
  // and heard of through one watch of the store (`laneWatch`), not by a subscription to it of each edge
  const { edgesStore } = useReactFlowStoreApi();
  const watchLanes = laneWatch(edgesStore);
  const lane = useSyncExternalStore(watchLanes, () =>
    laneAssignments(edgesStore.getState().edges).get(id),
  );
  const members = useSyncExternalStore(watchLanes, () => {
    laneAssignments(edgesStore.getState().edges);

    return laneMembers(id);
  });
  // the names of a group are put apart by how high each is; an edge alone reads and subscribes to nothing
  const heights = labelHeightsOf(edgesStore);
  const nameHeights = useLabelHeights(heights, members);
  const hasName = (data?.label ?? '') !== '';

  useEffect(() => {
    if (!hasName) {
      heights.drop(id);
    }
  }, [heights, id, hasName]);
  useEffect(() => () => heights.drop(id), [heights, id]);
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

      if (lane !== undefined) {
        return laned(from, to, lane, d, parseHeights(nameHeights));
      }

      return [d, x, y, smoothStepCorners(from, to)] as const;
    }

    return bent(from, to, bends, plain);
  }, [
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    bends,
    plain,
    lane,
    nameHeights,
  ]);
  // the size of the box of the name, to keep the ghosts of bends from standing under it
  const [labelSize, setLabelSize] = useState<Pick<EdgeLabelBox, 'width' | 'height'> | null>(null);
  const onLabelSize = useCallback(
    (width: number, height: number) => {
      setLabelSize((prev) =>
        prev?.width === width && prev.height === height ? prev : { width, height },
      );
      // the height does not depend on where the name stands, so the row of names settles at once
      heights.set(id, height);
    },
    [heights, id],
  );
  const addBendAt = (at: Point) => {
    if (send === null) {
      return;
    }

    const next = insertedWaypoints(source, target, bends ?? [], at);

    if (next !== null) {
      send({ type: SCHEMA_COMMAND.setEdgeWaypoints, id, waypoints: next });
    }
  };

  const addBend = (event: MouseEvent) =>
    addBendAt(screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }));
  const label: EdgeLabelBox | null =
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
        watch={selected || members !== undefined}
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

/** The line of an edge in a lane: `d` is the path it would have alone, which the middle lane of an odd group keeps. */
function laned(
  source: PathAnchor,
  target: PathAnchor,
  lane: EdgeLane,
  d: string,
  nameHeights: readonly number[],
) {
  const { path, labelX, labelY, points } = lanePath(
    source,
    target,
    lane,
    EDGE_CORNER_RADIUS,
    nameHeights,
  );

  return [path ?? d, labelX, labelY, points] as const;
}

function bent(source: PathAnchor, target: PathAnchor, bends: readonly Point[], plain: boolean) {
  const draw = plain ? plainPath : orthogonalPath;
  const { path, labelX, labelY, points } = draw(source, target, bends, EDGE_CORNER_RADIUS);

  return [path, labelX, labelY, points] as const;
}
