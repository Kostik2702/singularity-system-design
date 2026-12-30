import { getSmoothStepPath, Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import { at } from './testing/fixtures-dom';
import { smoothStepCorners } from './xyflow-adapter';

/** What the library writes for an edge without rounding: the string the adapter reads back. */
function libraryPath(source: PathAnchor, target: PathAnchor): string {
  const sides: Record<string, Position> = {
    left: Position.Left,
    right: Position.Right,
    top: Position.Top,
    bottom: Position.Bottom,
  };
  const [path] = getSmoothStepPath({
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition: sides[source.side] ?? Position.Right,
    targetX: target.x,
    targetY: target.y,
    targetPosition: sides[target.side] ?? Position.Left,
    borderRadius: 0,
  });

  return path;
}

type Form = [name: string, source: PathAnchor, target: PathAnchor, corners: [number, number][]];

const FORMS: Form[] = [
  [
    'a Z through the middle, right to left',
    at(0, 0, 'right'),
    at(200, 100, 'left'),
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [200, 100],
    ],
  ],
  [
    'a straight line, right to left at one height',
    at(0, 0, 'right'),
    at(200, 0, 'left'),
    [
      [0, 0],
      [200, 0],
    ],
  ],
  [
    'a Z through the middle, bottom to top',
    at(0, 0, 'bottom'),
    at(100, 200, 'top'),
    [
      [0, 0],
      [0, 100],
      [100, 100],
      [100, 200],
    ],
  ],
  [
    'an L, right to top',
    at(0, 0, 'right'),
    at(100, 100, 'top'),
    [
      [0, 0],
      [100, 0],
      [100, 100],
    ],
  ],
  [
    'an L, bottom to left',
    at(0, 0, 'bottom'),
    at(100, 100, 'left'),
    [
      [0, 0],
      [0, 100],
      [100, 100],
    ],
  ],
];

describe('smoothStepCorners: the corners of the line React Flow draws without bends', () => {
  const rows = FORMS.map(
    ([name, source, target, corners]) => [name, { source, target, corners }] as const,
  );

  it.each(rows)('%s', (_name, { source, target, corners }) => {
    expect(smoothStepCorners(source, target)).toEqual(corners.map(([x, y]) => ({ x, y })));
  });

  it('starts at the source and ends at the target whatever the sides', () => {
    const sides = ['left', 'right', 'top', 'bottom'] as const;

    for (const from of sides) {
      for (const to of sides) {
        const corners = smoothStepCorners(at(10, 20, from), at(310, 220, to));

        expect(corners[0]).toEqual({ x: 10, y: 20 });
        expect(corners[corners.length - 1]).toEqual({ x: 310, y: 220 });
      }
    }
  });

  it('keeps fractional coordinates', () => {
    const corners = smoothStepCorners(at(0.5, 0.25, 'right'), at(100.75, 50.5, 'left'));

    expect(corners[0]).toEqual({ x: 0.5, y: 0.25 });
    expect(corners[corners.length - 1]).toEqual({ x: 100.75, y: 50.5 });
  });

  it('refuses a side that is no side of a node', () => {
    expect(() =>
      smoothStepCorners(at(0, 0, 'middle' as PathAnchor['side']), at(100, 100, 'left')),
    ).toThrow('Unknown side of a handle: middle');
    expect(() =>
      smoothStepCorners(at(0, 0, 'right'), at(100, 100, '' as PathAnchor['side'])),
    ).toThrow('Unknown side of a handle: ');
  });
});

describe('the contract with getSmoothStepPath at borderRadius 0', () => {
  // `smoothStepCorners` reads the numbers out of the string `d` in pairs; these pin the format it relies
  // on, so a library that changes the way it writes the path fails here and not in the editor.
  it.each(FORMS)('%s: only M, L and Q, in plain decimals', (_name, source, target) => {
    const path = libraryPath(source, target);

    expect(path).toMatch(/^M[\d\s.,LQ-]+$/);
    const numbers = path.match(/-?\d+(?:\.\d+)?/g) ?? [];

    expect(numbers.length).toBeGreaterThanOrEqual(4);
    expect(numbers.length % 2).toBe(0);
  });

  it('writes a corner at radius 0 as a curve that does not curve: its control point is its end point', () => {
    const path = libraryPath(at(0, 0, 'right'), at(100, 100, 'top'));
    const curves = [...path.matchAll(/Q\s*(-?[\d.]+),(-?[\d.]+)\s+(-?[\d.]+),(-?[\d.]+)/g)];

    expect(curves).toHaveLength(1);
    expect(curves[0]?.slice(1, 3)).toEqual(curves[0]?.slice(3, 5));
  });

  it('writes fractional coordinates as plain decimals too', () => {
    const path = libraryPath(at(0.5, 0.25, 'right'), at(100.75, 50.5, 'left'));

    expect(path).not.toMatch(/[eE]/);
    expect(path).toContain('100.75');
  });

  it('starts at the source and ends at the target', () => {
    const numbers = (
      libraryPath(at(0, 0, 'right'), at(200, 0, 'left')).match(/-?\d+(?:\.\d+)?/g) ?? []
    ).map(Number);

    expect(numbers.slice(0, 2)).toEqual([0, 0]);
    expect(numbers.slice(-2)).toEqual([200, 0]);
  });
});
