import { getSmoothStepPath } from '@xyflow/react';
import { useMemo, useState } from 'react';
import type { EdgeLineShape, ShapedEdge } from '@/common/types/canvas/flow-edge';
import type { PathAnchor } from '@/common/types/canvas/edge-path';
import { parseHeights } from '@/canvas/edge-label-sizes';
import { lanePath } from '@/canvas/edge-lanes';
import { orthogonalPath, plainPath } from '@/canvas/edge-path';
import { EDGE_CORNER_RADIUS } from '@/canvas/metrics';
import { smoothStepCorners } from '@/canvas/xyflow-adapter';

/**
 * The line of an edge: `line` is its SVG path, where its name goes and the corners of the polyline;
 * `onMoving` is told when a bend of it starts and stops being dragged.
 */
export function useEdgePath(edge: ShapedEdge, { lane, nameHeights }: EdgeLineShape) {
  const { sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition } = edge;
  const bends = edge.data?.waypoints;
  // A line that has to be looked for round the nodes takes up to a few ms, and a drag asks for one at every
  // move. While a bend of this line (`isHandleMoving`) or a node at its end (`data.moving`) is being dragged,
  // it is drawn plain, as it was drawn before there was a search; when the drag ends it is looked for once.
  const [isHandleMoving, setIsHandleMoving] = useState(false);
  const isPlain = isHandleMoving || edge.data?.moving === true;
  const line = useMemo(() => {
    const from: PathAnchor = { x: sourceX, y: sourceY, side: sourcePosition };
    const to: PathAnchor = { x: targetX, y: targetY, side: targetPosition };

    if (bends === undefined || bends.length === 0) {
      const [alone, x, y] = getSmoothStepPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
        borderRadius: EDGE_CORNER_RADIUS,
      });

      if (lane === undefined) {
        return [alone, x, y, smoothStepCorners(from, to)] as const;
      }

      const heights = parseHeights(nameHeights);
      const { path, labelX, labelY, points } = lanePath(
        from,
        to,
        lane,
        EDGE_CORNER_RADIUS,
        heights,
      );

      // the middle lane of an odd group keeps the path the edge would have alone
      return [path ?? alone, labelX, labelY, points] as const;
    }

    const draw = isPlain ? plainPath : orthogonalPath;
    const { path, labelX, labelY, points } = draw(from, to, bends, EDGE_CORNER_RADIUS);

    return [path, labelX, labelY, points] as const;
  }, [
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    bends,
    isPlain,
    lane,
    nameHeights,
  ]);

  return { line, bends, onMoving: setIsHandleMoving };
}
