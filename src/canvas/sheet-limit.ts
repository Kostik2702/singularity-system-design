/**
 * Where the sheet lets a node or a bend go: no further than `SHEET_LIMIT` from its origin. The limit is
 * the sheet's only: the model and the files take any place, and what stands beyond the limit stays
 * there until it is moved.
 */
import type { Point } from '@/common/types/canvas/point';
import type { MovedObject } from '@/common/types/canvas/sheet-limit';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { edgeWaypoints } from '@/model';
import { layoutPosition } from './geometry';
import { SHEET_LAST, SHEET_LIMIT } from './metrics';

function beyond(value: number) {
  return Math.abs(value) > SHEET_LIMIT;
}

function clamp(value: number) {
  return Math.min(Math.max(value, -SHEET_LAST), SHEET_LAST);
}

/** The place for something new: inside the limit on both axes. */
export function clampPoint({ x, y }: Point): Point {
  return { x: clamp(x), y: clamp(y) };
}

/**
 * How many nodes and bends stand beyond the limit, each counted once. The bends of a loop are not on
 * the sheet and nothing can move them, so they are left out, as is a layout entry without its object.
 */
export function countBeyondLimit(schema: SchemaFile): number {
  const points = [
    ...schema.nodes.map((node) => layoutPosition(schema, node.id)),
    ...schema.edges.flatMap((edge) =>
      edge.from.node === edge.to.node ? [] : edgeWaypoints(schema, edge.id),
    ),
  ];

  return points.filter(({ x, y }) => beyond(x) || beyond(y)).length;
}

/** How much of the way of the group is given back on the axis, so that it stops at the limit as one. */
function givenBack(moves: readonly MovedObject[], axis: 'x' | 'y'): number {
  // how far past the last place the group is asked to go, and the least it is asked to go at all
  let over = 0;
  let under = 0;
  let least = Infinity;
  let most = -Infinity;

  for (const { from, to } of moves) {
    // what stood beyond the limit does not hold the group
    if (beyond(from[axis])) {
      continue;
    }

    over = Math.max(over, to[axis] - SHEET_LAST);
    under = Math.min(under, to[axis] + SHEET_LAST);
    least = Math.min(least, to[axis] - from[axis]);
    most = Math.max(most, to[axis] - from[axis]);
  }

  // never against the way the group goes: an axis it does not move along is not pulled back
  return Math.min(over, Math.max(0, least)) + Math.max(under, Math.min(0, most));
}

function limitedPlace({ from, to }: MovedObject, axis: 'x' | 'y', back: number): number {
  const start = from[axis];

  if (beyond(start)) {
    return clamp(to[axis] - back);
  }

  // a start between the last place and the limit is left alone until it is pushed outward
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
 * Where the objects moved together stand, in their order. The group stops as one, each axis on its own,
 * so the distances in it stay; an object that stood beyond the limit goes to the limit on every axis it
 * was beyond it on. A place is worked out from where the move began, never from the last step of it.
 */
export function limitedMoves(moves: readonly MovedObject[]): Point[] {
  const xBack = givenBack(moves, 'x');
  const yBack = givenBack(moves, 'y');

  return moves.map((move) => ({
    x: limitedPlace(move, 'x', xBack),
    y: limitedPlace(move, 'y', yBack),
  }));
}
