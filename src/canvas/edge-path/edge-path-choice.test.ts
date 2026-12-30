import { Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import { handleAnchor } from '@/canvas/geometry';
import { orthogonalPath } from './edge-path';

/** The line from a node at the origin of the sheet to a node whose corner is `corner`. */
function lineFrom(side: Position, to: { corner: Point; side: Position }, bends: Point[]) {
  const source = handleAnchor({ x: 0, y: 0 }, side);

  return orthogonalPath({ source, target: handleAnchor(to.corner, to.side) }, bends).points;
}

function pointsOf(...pairs: [number, number][]): Point[] {
  return pairs.map(([x, y]) => ({ x, y }));
}

describe('orthogonalPath: which of the ways round is drawn', () => {
  it('takes the one with fewer corners of two equally long ways', () => {
    const target = { corner: { x: -12, y: -168 }, side: Position.Bottom };

    const line = lineFrom(Position.Left, target, [{ x: 0, y: 0 }]);

    expect(line).toEqual(pointsOf([-6, 32], [-24, 32], [-24, 0], [80, 0], [80, -98]));
  });

  it('does not count stretches that only touch at their ends as drawn over each other', () => {
    const target = { corner: { x: 120, y: -96 }, side: Position.Bottom };

    const line = lineFrom(Position.Right, target, [{ x: -24, y: -36 }]);

    expect(line).toEqual(
      pointsOf(
        [190, 32],
        [212, 32],
        [212, -16],
        [-24, -16],
        [-24, -36],
        [90, -36],
        [90, -12],
        [214, -12],
        [214, -16],
        [212, -16],
        [212, -26],
      ),
    );
  });

  it('keeps looking for a way that is clear of itself up to the last search it may take', () => {
    const target = { corner: { x: 0, y: 84 }, side: Position.Right };

    const line = lineFrom(Position.Bottom, target, [{ x: -24, y: 12 }]);

    expect(line).toEqual(
      pointsOf([92, 70], [92, 74], [-24, 74], [-24, -30], [214, -30], [214, 116], [190, 116]),
    );
  });

  it('goes round the bodies with all the steps that one line may take', () => {
    const target = { corner: { x: 12, y: 264 }, side: Position.Bottom };
    const bends = pointsOf([168, -12], [-84, 60], [72, 0]);

    const line = lineFrom(Position.Left, target, bends);

    expect(line).toEqual(
      pointsOf(
        [-6, 32],
        [-12, 32],
        [-12, -12],
        [168, -12],
        [168, -24],
        [-24, -24],
        [-24, 60],
        [-84, 60],
        [-84, -36],
        [80, -36],
        [80, 0],
        [68, 0],
        [68, -48],
        [0, -48],
        [0, 352],
        [104, 352],
        [104, 334],
      ),
    );
  });
});
