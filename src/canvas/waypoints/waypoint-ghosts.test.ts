import { describe, expect, it } from 'vitest';
import type { EdgeLabelBox } from '@/common/types/canvas/waypoints/waypoint-ghosts';
import { HANDLE_SIZE, SNAP_STEP } from '@/canvas/metrics';
import { ghostPositions } from './waypoint-ghosts';

const POINT_A = { x: 0, y: 0 };

describe('ghostPositions', () => {
  it('puts one ghost in the middle of each leg, on the grid along the leg', () => {
    const points = [POINT_A, { x: 120, y: 0 }, { x: 120, y: 96 }];

    expect(ghostPositions(points, null)).toEqual([
      { x: 60, y: 0 },
      { x: 120, y: 48 },
    ]);
    const odd = ghostPositions([POINT_A, { x: 100, y: 0 }], null);

    expect(odd[0]!.x % SNAP_STEP).toBe(0);
    expect(odd[0]!.y).toBe(0);
  });

  it('keeps the ghost where it is when the name is off the leg', () => {
    const label: EdgeLabelBox = { x: 60, y: 60, width: 40, height: 16 };

    expect(ghostPositions([POINT_A, { x: 120, y: 0 }], label)).toEqual([{ x: 60, y: 0 }]);
  });

  it('moves the ghost along the leg off the box of the name, to the nearer free place', () => {
    const label: EdgeLabelBox = { x: 60, y: 0, width: 60, height: 16 };
    const [ghost] = ghostPositions([POINT_A, { x: 240, y: 0 }], label);

    expect(ghost).toBeDefined();
    expect(ghost!.y).toBe(0);
    expect(ghost!.x % SNAP_STEP).toBe(0);
    expect(Math.abs(ghost!.x - label.x)).toBeGreaterThan(label.width / 2);
    // The name is a little left of the middle, so the free place on the right is the nearer
    expect(ghost!.x).toBeGreaterThan(label.x);
  });

  it('keeps the whole area of click of the ghost off the box of the name', () => {
    for (const width of [20, 60, 90]) {
      const label: EdgeLabelBox = { x: 120, y: 0, width, height: 16 };
      const [ghost] = ghostPositions([POINT_A, { x: 400, y: 0 }], label);

      expect(ghost).toBeDefined();
      expect(Math.abs(ghost!.x - label.x)).toBeGreaterThan(width / 2 + HANDLE_SIZE);
    }

    // Across the leg too: a leg that passes close beside the name
    const beside: EdgeLabelBox = { x: 60, y: 20, width: 40, height: 16 };
    const [near] = ghostPositions([POINT_A, { x: 120, y: 0 }], beside);

    expect(near).toBeDefined();
    expect(Math.abs(near!.x - beside.x)).toBeGreaterThan(20 + HANDLE_SIZE);
  });

  it('moves the ghost of a vertical leg along it', () => {
    const label: EdgeLabelBox = { x: 0, y: 120, width: 60, height: 20 };
    const [ghost] = ghostPositions([POINT_A, { x: 0, y: 240 }], label);

    expect(ghost!.x).toBe(0);
    expect(Math.abs(ghost!.y - 120)).toBeGreaterThan(10);
  });

  it('shows no ghost on a leg shorter than the name, nor on one too short to hold it', () => {
    const label: EdgeLabelBox = { x: 30, y: 0, width: 120, height: 16 };

    expect(ghostPositions([POINT_A, { x: 60, y: 0 }], label)).toEqual([]);
    expect(ghostPositions([POINT_A, { x: 6, y: 0 }], null)).toEqual([]);
    expect(ghostPositions([POINT_A], null)).toEqual([]);
  });
});
