import { describe, expect, it } from 'vitest';
import { orthogonalPath, type PathAnchor, type PathPoint } from './edge-path';

const at = (x: number, y: number, side: string): PathAnchor => ({ x, y, side });

function onlyRightAngles(points: readonly PathPoint[]) {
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
    const tail = (points: PathPoint[]) =>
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
