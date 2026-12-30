import { getSmoothStepPath } from '@xyflow/react';
import { useMemo, useState } from 'react';
import type { EdgeLineShape, ShapedEdge } from '@/common/types/canvas/edge/flow-edge';
import type { LineEnds, PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import { parseHeights } from '@/canvas/edge/edge-label-sizes';
import { lanePath } from '@/canvas/edge-path/edge-lanes';
import { orthogonalPath, plainPath } from '@/canvas/edge-path/edge-path';
import { EDGE_CORNER_RADIUS } from '@/canvas/metrics';
import { smoothStepCorners } from '@/canvas/xyflow-adapter';

/** `onMoving` is told when a bend of the line starts and stops being dragged. */
export function useEdgePath(edge: ShapedEdge, { lane, nameHeights }: EdgeLineShape) {
  const { sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition } = edge;
  const bends = edge.data?.waypoints;
  // A search round the nodes takes up to a few ms and a drag asks for one at every move, so while a bend
  // of this line or a node at its end is dragged it is drawn plain, and looked for once when the drag ends.
  const [isHandleMoving, setIsHandleMoving] = useState(false);
  const isPlain = isHandleMoving || edge.data?.isMoving === true;
  const line = useMemo(() => {
    const from: PathAnchor = { x: sourceX, y: sourceY, side: sourcePosition };
    const to: PathAnchor = { x: targetX, y: targetY, side: targetPosition };
    const ends: LineEnds = { source: from, target: to };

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
      const drawing = { cornerRadius: EDGE_CORNER_RADIUS, heights };
      const { path, labelX, labelY, points } = lanePath(ends, lane, drawing);

      // The middle lane of an odd group keeps the path the edge would have alone
      return [path ?? alone, labelX, labelY, points] as const;
    }

    const draw = isPlain ? plainPath : orthogonalPath;
    const { path, labelX, labelY, points } = draw(ends, bends, EDGE_CORNER_RADIUS);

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
