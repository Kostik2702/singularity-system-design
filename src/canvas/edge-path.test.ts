import { getSmoothStepPath, Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { EDGE_CORNER_RADIUS } from './metrics';
import { orthogonalPath, polylineLength } from './edge-path';
import { at } from './fixtures-dom';
import type { Point } from './geometry';

function onlyRightAngles(points: readonly Point[]) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    expect(a.x === b.x || a.y === b.y).toBe(true);
    expect(a.x === b.x && a.y === b.y).toBe(false);
  }
}

describe('orthogonalPath', () => {
  it('leaves a right handle horizontally and enters a left handle horizontally', () => {
    const { points } = orthogonalPath(at(0, 0, 'right'), at(100, 50, 'left'), [{ x: 40, y: 80 }]);
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 80 },
      { x: 40, y: 50 },
      { x: 100, y: 50 },
    ]);
    onlyRightAngles(points);
  });

  it('leaves a bottom handle vertically and enters a top handle vertically', () => {
    const { points } = orthogonalPath(at(0, 0, 'bottom'), at(100, 200, 'top'), [{ x: 60, y: 90 }]);
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 90 },
      { x: 100, y: 90 },
      { x: 100, y: 200 },
    ]);
    onlyRightAngles(points);
  });

  it('turns first between two bends: the first leg is perpendicular to the one before', () => {
    const { points } = orthogonalPath(at(0, 0, 'right'), at(300, 200, 'left'), [
      { x: 50, y: 50 },
      { x: 150, y: 120 },
    ]);
    // 1st stretch ends on a vertical leg, so the 2nd starts horizontal (to x 150, y 50)
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 150, y: 200 },
      { x: 300, y: 200 },
    ]);
    onlyRightAngles(points);
  });

  it('draws a single straight leg between points that share an axis', () => {
    const { points, path } = orthogonalPath(at(0, 0, 'right'), at(100, 0, 'left'), [
      { x: 50, y: 0 },
    ]);
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    expect(path).toBe('M 0 0 L 100 0');
  });

  it('leaves no zero-length leg for repeated or coinciding points', () => {
    const { points } = orthogonalPath(at(0, 0, 'right'), at(100, 100, 'left'), [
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
    onlyRightAngles(points);
  });

  it('handles a bend on the handle itself and a bend on the other handle', () => {
    const { points } = orthogonalPath(at(0, 0, 'right'), at(100, 0, 'left'), [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  });

  it('puts the name at the middle of the polyline by length', () => {
    // legs of 50, 100 and 50: the middle, 100 along, is the middle of the long leg
    const { labelX, labelY } = orthogonalPath(at(0, 0, 'right'), at(100, 100, 'left'), [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]);
    expect([labelX, labelY]).toEqual([50, 50]);
  });

  it('puts the name at the start of an empty line', () => {
    const { labelX, labelY } = orthogonalPath(at(7, 9, 'right'), at(7, 9, 'left'), []);
    expect([labelX, labelY]).toEqual([7, 9]);
  });

  it('keeps the bends in place when the source moves: only the first stretch changes', () => {
    const bends = [
      { x: 200, y: 60 },
      { x: 200, y: 300 },
    ];
    const target = at(500, 300, 'left');
    const before = orthogonalPath(at(0, 0, 'right'), target, bends).points;
    const after = orthogonalPath(at(0, 40, 'right'), target, bends).points;
    // everything from the first bend on is the same
    const tail = (points: Point[]) =>
      points.slice(points.findIndex((p) => p.x === 200 && p.y === 60));
    expect(tail(after)).toEqual(tail(before));
    expect(after[0]).toEqual({ x: 0, y: 40 });
    expect(before[0]).toEqual({ x: 0, y: 0 });
  });

  it('is a plain right-angled connection without bends', () => {
    expect(orthogonalPath(at(0, 0, 'right'), at(100, 50, 'left'), []).points).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]);
  });
});

describe('orthogonalPath corner rounding', () => {
  const r = 10;
  const noNaN = (path: string) => expect(path).not.toMatch(/NaN|Infinity/);

  it('rounds a corner with a Q curve through the corner point, r short on both legs', () => {
    const { path } = orthogonalPath(at(0, 0, 'right'), at(100, 100, 'left'), [{ x: 50, y: 50 }], r);
    // (0,0) -> (50,0) -> (50,100) -> (100,100)
    expect(path).toBe('M 0 0 L 40 0 Q 50 0 50 10 L 50 90 Q 50 100 60 100 L 100 100');
  });

  it('keeps the sharp corners without a radius', () => {
    const { path } = orthogonalPath(at(0, 0, 'right'), at(100, 100, 'left'), [{ x: 50, y: 50 }]);
    expect(path).toBe('M 0 0 L 50 0 L 50 100 L 100 100');
  });

  it('rounds in every direction and keeps the straight legs horizontal or vertical', () => {
    const { path } = orthogonalPath(at(100, 100, 'left'), at(0, 0, 'right'), [{ x: 50, y: 50 }], r);
    expect(path).toBe('M 100 100 L 60 100 Q 50 100 50 90 L 50 10 Q 50 0 40 0 L 0 0');
  });

  it('limits the radius to half of a short leg', () => {
    // the middle leg is 8 long: r becomes 4 on both of its corners
    const { path } = orthogonalPath(at(0, 0, 'right'), at(100, 8, 'left'), [{ x: 50, y: 4 }], r);
    expect(path).toBe('M 0 0 L 46 0 Q 50 0 50 4 L 50 4 Q 50 8 54 8 L 100 8');
    noNaN(path);
  });

  it('uses the shorter of two neighbours, not the longer one', () => {
    const { path } = orthogonalPath(at(0, 0, 'right'), at(100, 100, 'left'), [{ x: 6, y: 50 }], r);
    // first leg is 6 long: r is 3 at the first corner
    expect(path.startsWith('M 0 0 L 3 0 Q 6 0 6 3')).toBe(true);
  });

  it('draws a turn back over the same leg as a sharp corner, without NaN', () => {
    const { path, points } = orthogonalPath(
      at(0, 0, 'right'),
      at(100, 0, 'left'),
      [{ x: 150, y: 0 }],
      r,
    );
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 150, y: 0 },
      { x: 100, y: 0 },
    ]);
    expect(path).toBe('M 0 0 L 150 0 L 100 0');
    noNaN(path);
  });

  it('gives no NaN for coinciding points and a bend on a handle', () => {
    const { path } = orthogonalPath(
      at(0, 0, 'right'),
      at(100, 100, 'left'),
      [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 100 },
        { x: 100, y: 100 },
      ],
      r,
    );
    expect(path).toBe('M 0 0 L 40 0 Q 50 0 50 10 L 50 90 Q 50 100 60 100 L 100 100');
  });

  it('puts the name at the middle of the straight polyline, as with sharp corners', () => {
    const bends = [{ x: 50, y: 50 }];
    const sharp = orthogonalPath(at(0, 0, 'right'), at(100, 100, 'left'), bends);
    const round = orthogonalPath(at(0, 0, 'right'), at(100, 100, 'left'), bends, r);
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
    // a smoothstep with a step in the middle: the corner at (110,20) is L before, Q through the corner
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
      at(0, 0, 'right'),
      at(100, 100, 'left'),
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
    const { points } = orthogonalPath(at(0, 0, 'right'), at(100, 100, 'left'), [{ x: 50, y: 50 }]);
    expect(polylineLength(points)).toBe(
      points.slice(1).reduce((sum, p, i) => {
        const prev = points[i]!;
        return sum + Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
      }, 0),
    );
    expect(polylineLength(points)).toBe(200);
  });
});
