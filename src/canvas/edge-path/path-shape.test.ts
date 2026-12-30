import { getSmoothStepPath, Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import { EDGE_CORNER_RADIUS } from '@/canvas/metrics';
import { at } from '@/canvas/testing/fixtures-dom';
import { orthogonalPath, polylineLength } from './edge-path';
import { violations } from './testing/line-rules';

function expectRightAngles(points: readonly Point[]) {
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1]!;
    const end = points[i]!;

    expect(start.x === end.x || start.y === end.y).toBe(true);
    expect(start.x === end.x && start.y === end.y).toBe(false);
  }
}

function manhattanLength(points: readonly Point[]): number {
  let length = 0;

  for (let i = 1; i < points.length; i++) {
    const [previous, point] = [points[i - 1]!, points[i]!];

    length += Math.abs(point.x - previous.x) + Math.abs(point.y - previous.y);
  }

  return length;
}

describe('orthogonalPath', () => {
  it('leaves a right handle horizontally and enters a left handle horizontally, a detour round a bend below the way, not a stub', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 50, 'left') }, [
      { x: 40, y: 80 },
    ]);

    // Down to the bend's level, along it past the bend and up into the handle: no dead-end branch
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 24, y: 0 },
      { x: 24, y: 80 },
      { x: 76, y: 80 },
      { x: 76, y: 50 },
      { x: 100, y: 50 },
    ]);
    expectRightAngles(points);
  });

  it('leaves a bottom handle vertically and enters a top handle vertically', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'bottom'), target: at(100, 200, 'top') }, [
      { x: 60, y: 90 },
    ]);

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 90 },
      { x: 100, y: 90 },
      { x: 100, y: 200 },
    ]);
    expectRightAngles(points);
  });

  it('turns first between two bends: the first leg is perpendicular to the one before', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(300, 200, 'left') }, [
      { x: 50, y: 50 },
      { x: 150, y: 120 },
    ]);

    // 1st stretch ends on a vertical leg, so the 2nd starts horizontal (to x 150, y 50); the plain line
    // keeps the rules, so it is the one drawn
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 150, y: 200 },
      { x: 300, y: 200 },
    ]);
    expectRightAngles(points);
  });

  it('draws a single straight leg between points that share an axis', () => {
    const { points, path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 0, 'left') },
      [{ x: 50, y: 0 }],
    );

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    expect(path).toBe('M 0 0 L 100 0');
  });

  it('leaves no zero-length leg for repeated or coinciding points', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 100, 'left') }, [
      { x: 50, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 100 },
      { x: 50, y: 100 },
      { x: 100, y: 100 },
    ]);

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 100 },
      { x: 100, y: 100 },
    ]);
    expectRightAngles(points);
  });

  it('handles a bend on the handle itself and a bend on the other handle', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 0, 'left') }, [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  });

  it('puts the name at the middle of the polyline by length', () => {
    // Legs of 50, 100 and 50: the middle, 100 along, is the middle of the long leg
    const { labelX, labelY } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [
        { x: 50, y: 0 },
        { x: 50, y: 100 },
      ],
    );

    expect([labelX, labelY]).toEqual([50, 50]);
  });

  it('puts the name at the start of an empty line', () => {
    const { labelX, labelY } = orthogonalPath(
      { source: at(7, 9, 'right'), target: at(7, 9, 'left') },
      [],
    );

    expect([labelX, labelY]).toEqual([7, 9]);
  });

  it('keeps the bends in place when the source moves: only the first stretch changes', () => {
    const bends = [
      { x: 200, y: 60 },
      { x: 200, y: 300 },
    ];
    const target = at(500, 300, 'left');
    const before = orthogonalPath({ source: at(0, 0, 'right'), target }, bends).points;
    const after = orthogonalPath({ source: at(0, 40, 'right'), target }, bends).points;
    // Everything from the first bend on is the same
    const tail = (points: Point[]) =>
      points.slice(points.findIndex((point) => point.x === 200 && point.y === 60));

    expect(tail(after)).toEqual(tail(before));
    expect(after[0]).toEqual({ x: 0, y: 40 });
    expect(before[0]).toEqual({ x: 0, y: 0 });
  });

  it('is a plain right-angled connection without bends: out of the handle, across, into the handle', () => {
    expect(
      orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 50, 'left') }, []).points,
    ).toEqual([
      { x: 0, y: 0 },
      { x: 76, y: 0 },
      { x: 76, y: 50 },
      { x: 100, y: 50 },
    ]);
  });
});

describe('orthogonalPath corner rounding', () => {
  const radius = 10;
  const noNaN = (path: string) => expect(path).not.toMatch(/NaN|Infinity/);

  it('rounds a corner with a Q curve through the corner point, r short on both legs', () => {
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [{ x: 50, y: 50 }],
      radius,
    );

    // (0,0) -> (50,0) -> (50,100) -> (100,100)
    expect(path).toBe('M 0 0 L 40 0 Q 50 0 50 10 L 50 90 Q 50 100 60 100 L 100 100');
  });

  it('keeps the sharp corners without a radius', () => {
    const { path } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 100, 'left') }, [
      { x: 50, y: 50 },
    ]);

    expect(path).toBe('M 0 0 L 50 0 L 50 100 L 100 100');
  });

  it('rounds in every direction and keeps the straight legs horizontal or vertical', () => {
    const { path } = orthogonalPath(
      { source: at(100, 100, 'left'), target: at(0, 0, 'right') },
      [{ x: 50, y: 50 }],
      radius,
    );

    expect(path).toBe('M 100 100 L 60 100 Q 50 100 50 90 L 50 10 Q 50 0 40 0 L 0 0');
  });

  it('limits the radius to half of a short leg', () => {
    // The middle leg is 8 long: r becomes 4 on both of its corners
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 8, 'left') },
      [{ x: 50, y: 4 }],
      radius,
    );

    expect(path).toBe('M 0 0 L 46 0 Q 50 0 50 4 L 50 4 Q 50 8 54 8 L 100 8');
    noNaN(path);
  });

  it('uses the shorter of two neighbours, not the longer one', () => {
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [{ x: 6, y: 50 }],
      radius,
    );

    // First leg is 6 long: r is 3 at the first corner
    expect(path.startsWith('M 0 0 L 3 0 Q 6 0 6 3')).toBe(true);
  });

  it('draws a bend inside the target node without NaN: through it, and into the handle from outside', () => {
    const source = at(0, 0, 'right');
    const target = at(100, 0, 'left');
    const bend = { x: 150, y: 0 };
    const { path, points } = orthogonalPath({ source, target }, [bend], radius);

    // No line avoids the node and passes the bend, so the node is not kept clear; the rest of the rules hold
    expect(violations(points, { source, target, rects: [] }, [bend])).toEqual([]);
    noNaN(path);
  });

  it('draws a turn back over the same leg as a sharp corner, without NaN, when the ends are on one point', () => {
    const { path, points } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(0, 0, 'left') },
      [{ x: 150, y: 0 }],
      radius,
    );

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 150, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(path).toBe('M 0 0 L 150 0 L 0 0');
    noNaN(path);
  });

  it('gives no NaN for coinciding points and a bend on a handle', () => {
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 100 },
        { x: 100, y: 100 },
      ],
      radius,
    );

    expect(path).toBe('M 0 0 L 40 0 Q 50 0 50 10 L 50 90 Q 50 100 60 100 L 100 100');
  });

  it('puts the name at the middle of the straight polyline, as with sharp corners', () => {
    const bends = [{ x: 50, y: 50 }];
    const sharp = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      bends,
    );
    const round = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      bends,
      radius,
    );

    expect([round.labelX, round.labelY]).toEqual([sharp.labelX, sharp.labelY]);
  });

  it('is byte for byte the path of getSmoothStepPath without bends: the explicit radius is its default', () => {
    const base = {
      sourceX: 10,
      sourceY: 20,
      sourcePosition: Position.Right,
      targetX: 210,
      targetY: 120,
      targetPosition: Position.Left,
    };

    expect(getSmoothStepPath({ ...base, borderRadius: EDGE_CORNER_RADIUS })).toEqual(
      getSmoothStepPath(base),
    );
  });

  it('the rounded path of an edge with bends is the smoothstep corner form', () => {
    // A smoothstep with a step in the middle: the corner at (110,20) is L before, Q through the corner
    const [smooth] = getSmoothStepPath({
      sourceX: 0,
      sourceY: 0,
      sourcePosition: Position.Right,
      targetX: 100,
      targetY: 100,
      targetPosition: Position.Left,
      borderRadius: EDGE_CORNER_RADIUS,
    });
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [{ x: 50, y: 50 }],
      EDGE_CORNER_RADIUS,
    );

    expect(path.replace(/\s+/g, '')).toBe(smooth.replace(/\s+/g, '').replace(/,/g, ''));
  });
});

describe('polylineLength', () => {
  it('is 0 for no point and for one point', () => {
    expect(polylineLength([])).toBe(0);
    expect(polylineLength([{ x: 5, y: 5 }])).toBe(0);
  });

  it('adds up the horizontal and vertical legs', () => {
    expect(
      polylineLength([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 40 },
        { x: 60, y: 40 },
      ]),
    ).toBe(180);
  });

  it('counts a leg that runs back as its length, not as a step back', () => {
    expect(
      polylineLength([
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 0, y: 0 },
      ]),
    ).toBe(100);
  });

  it('is the length of the line orthogonalPath draws', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 100, 'left') }, [
      { x: 50, y: 50 },
    ]);

    expect(polylineLength(points)).toBe(manhattanLength(points));
    expect(polylineLength(points)).toBe(200);
  });
});
