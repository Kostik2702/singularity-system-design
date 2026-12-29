import { getSmoothStepPath, Position } from '@xyflow/react';
import type { PathAnchor } from '../common/types/canvas/edge-path';
import type { Point } from '../common/types/canvas/point';
import { SIDE } from '../common/constants/canvas/side';

const POSITIONS: ReadonlyMap<string, Position> = new Map([
  [SIDE.left, Position.Left],
  [SIDE.right, Position.Right],
  [SIDE.top, Position.Top],
  [SIDE.bottom, Position.Bottom],
]);

function positionOf(side: string): Position {
  const position = POSITIONS.get(side);

  if (position === undefined) {
    throw new Error(`Unknown side of a handle: ${side}`);
  }

  return position;
}

/**
 * The corners of the line React Flow draws for an edge without bends (flow-edge/use-edge-path.ts), ends included:
 * its own path with the rounding off, read back as points. This depends on how the library writes the
 * path (`M x y L x y ...`, plain decimals), which xyflow-adapter.test.ts pins.
 */
export function smoothStepCorners(source: PathAnchor, target: PathAnchor): Point[] {
  const [path] = getSmoothStepPath({
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition: positionOf(source.side),
    targetX: target.x,
    targetY: target.y,
    targetPosition: positionOf(target.side),
    borderRadius: 0,
  });
  const numbers = (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const corners: Point[] = [];

  for (let i = 0; i + 1 < numbers.length; i += 2) {
    const p = { x: numbers[i] ?? 0, y: numbers[i + 1] ?? 0 };
    const last = corners[corners.length - 1];

    if (last === undefined || last.x !== p.x || last.y !== p.y) {
      corners.push(p);
    }
  }

  return corners;
}
