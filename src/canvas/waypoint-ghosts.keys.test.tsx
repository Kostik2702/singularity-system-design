import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WaypointGhosts } from './waypoint-ghosts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function ignore() {}

describe('WaypointGhosts keys', () => {
  it('keeps every ghost when two legs double back over each other and share a middle', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    // out along y=0 and back again: both legs have the middle (60, 0)
    const points = [
      { x: 0, y: 0 },
      { x: 120, y: 0 },
      { x: 0, y: 0 },
    ];

    render(
      <svg>
        <WaypointGhosts
          edgeId="e1"
          points={points}
          waypoints={[]}
          label={null}
          onAdd={ignore}
          onDoubleClick={ignore}
        />
      </svg>,
    );
    const ghosts = screen.getAllByTestId('canvas-waypoint-ghost');

    expect(ghosts.map((ghost) => ghost.getAttribute('data-ghost-index'))).toEqual(['0', '1']);
    expect(ghosts.map((ghost) => ghost.getAttribute('transform'))).toEqual([
      'translate(60 0)',
      'translate(60 0)',
    ]);
    const hasDuplicateKey = error.mock.calls.some((call) => String(call[0]).includes('same key'));

    expect(hasDuplicateKey).toBe(false);
  });

  it('keeps the DOM node of the same ghost when the parent renders again with new props', () => {
    const view = (points: { x: number; y: number }[]) => (
      <svg>
        <WaypointGhosts
          edgeId="e1"
          points={points}
          waypoints={[]}
          label={null}
          onAdd={ignore}
          onDoubleClick={ignore}
        />
      </svg>
    );
    const there = [
      { x: 0, y: 0 },
      { x: 120, y: 0 },
      { x: 0, y: 0 },
    ];
    const { rerender } = render(view(there));
    const before = screen.getAllByTestId('canvas-waypoint-ghost');

    // a new element with a new array of the same points: the ghosts are the same
    rerender(view(there.map((point) => ({ ...point }))));
    const same = screen.getAllByTestId('canvas-waypoint-ghost');

    expect(same).toHaveLength(2);
    expect(same[0]).toBe(before[0]);
    expect(same[1]).toBe(before[1]);
    // a leg is added at the end: the ghosts that were there stay
    rerender(view([...there, { x: 0, y: 96 }]));
    const grown = screen.getAllByTestId('canvas-waypoint-ghost');

    expect(grown).toHaveLength(3);
    expect(grown[0]).toBe(before[0]);
    expect(grown[1]).toBe(before[1]);
  });
});
