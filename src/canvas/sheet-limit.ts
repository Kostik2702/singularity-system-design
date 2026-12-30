/**
 * `SHEET_LIMIT` binds the sheet only: the model and the files take any place, and what stands beyond the
 * limit stays there until it is moved.
 */
import type { Point } from '@/common/types/canvas/point';
import type { MovedObject } from '@/common/types/canvas/sheet-limit';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { edgeWaypoints } from '@/model';
import { layoutPosition } from './geometry';
import { SHEET_LAST, SHEET_LIMIT } from './metrics';

function isBeyondLimit(value: number) {
  return Math.abs(value) > SHEET_LIMIT;
}

function clamp(value: number) {
  return Math.min(Math.max(value, -SHEET_LAST), SHEET_LAST);
}

export function clampPoint({ x, y }: Point): Point {
  return { x: clamp(x), y: clamp(y) };
}

/** Bends of a loop are not on the sheet and nothing can move them; an entry without its object is not either. */
export function countBeyondLimit(schema: SchemaFile): number {
  const points = [
    ...schema.nodes.map((node) => layoutPosition(schema, node.id)),
    ...schema.edges.flatMap((edge) =>
      edge.from.node === edge.to.node ? [] : edgeWaypoints(schema, edge.id),
    ),
  ];

  return points.filter(({ x, y }) => isBeyondLimit(x) || isBeyondLimit(y)).length;
}

/** How much of the way is given back on the axis, so that the group stops at the limit as one. */
function givenBack(moves: readonly MovedObject[], axis: 'x' | 'y'): number {
  // How far past the last place the group is asked to go, and the least it is asked to go at all
  let over = 0;
  let under = 0;
  let least = Infinity;
  let most = -Infinity;

  for (const { from, to } of moves) {
    // What stood beyond the limit does not hold the group
    if (isBeyondLimit(from[axis])) {
      continue;
    }

    over = Math.max(over, to[axis] - SHEET_LAST);
    under = Math.min(under, to[axis] + SHEET_LAST);
    least = Math.min(least, to[axis] - from[axis]);
    most = Math.max(most, to[axis] - from[axis]);
  }

  // Never against the way the group goes: an axis it does not move along is not pulled back
  return Math.min(over, Math.max(0, least)) + Math.max(under, Math.min(0, most));
}

function limitedPlace({ from, to }: MovedObject, axis: 'x' | 'y', back: number): number {
  const start = from[axis];

  if (isBeyondLimit(start)) {
    return clamp(to[axis] - back);
  }

  // A start between the last place and the limit is left alone until it is pushed outward
  const value = to[axis] - back;

  if (to[axis] > start) {
    return Math.min(value, SHEET_LAST);
  }

  if (to[axis] < start) {
    return Math.max(value, -SHEET_LAST);
  }

  return value;
}

/**
 * The group stops as one, each axis on its own, so its distances stay. A place is worked out from where the
 * move began, never from the last step of it.
 */
export function limitedMoves(moves: readonly MovedObject[]): Point[] {
  const xBack = givenBack(moves, 'x');
  const yBack = givenBack(moves, 'y');

  return moves.map((move) => ({
    x: limitedPlace(move, 'x', xBack),
    y: limitedPlace(move, 'y', yBack),
  }));
}
