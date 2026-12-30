import { describe, expect, it } from 'vitest';
import { getNodeType } from '@/model/registry';
import { nodeCornerAt } from '@/canvas/geometry';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT, SNAP_STEP } from '@/canvas/metrics';
import { newNodeCommand } from './palette-drop';

describe('nodeCornerAt', () => {
  it('puts the centre of a node on the point, then snaps the corner to the grid', () => {
    const corner = nodeCornerAt({ x: 500, y: 300 }, 'service');

    expect(corner.x % SNAP_STEP).toBe(0);
    expect(corner.y % SNAP_STEP).toBe(0);
    expect(Math.abs(corner.x + NODE_WIDTH / 2 - 500)).toBeLessThanOrEqual(SNAP_STEP / 2);
    expect(Math.abs(corner.y + NODE_HEIGHT / 2 - 300)).toBeLessThanOrEqual(SNAP_STEP / 2);
  });

  it('does not snap the point itself: the corner of a point already on the grid still moves by half the node', () => {
    expect(nodeCornerAt({ x: 600, y: 600 }, 'service')).toEqual({
      x: Math.round((600 - NODE_WIDTH / 2) / SNAP_STEP) * SNAP_STEP,
      y: Math.round((600 - NODE_HEIGHT / 2) / SNAP_STEP) * SNAP_STEP,
    });
  });

  it('centres a note, which is taller, by its own height', () => {
    const service = nodeCornerAt({ x: 600, y: 600 }, 'service');
    const note = nodeCornerAt({ x: 600, y: 600 }, 'note');

    expect(note.x).toBe(service.x);
    expect(Math.abs(note.y + NOTE_HEIGHT / 2 - 600)).toBeLessThanOrEqual(SNAP_STEP / 2);
    expect(note.y).toBeLessThan(service.y);
  });

  it('treats a type the registry does not know like a standard node', () => {
    expect(nodeCornerAt({ x: 600, y: 600 }, 'no_such_type')).toEqual(
      nodeCornerAt({ x: 600, y: 600 }, 'service'),
    );
  });
});

describe('newNodeCommand', () => {
  it('is one addNode named by the label of its type, at the corner it is given', () => {
    expect(newNodeCommand('n_1', 'service', { x: 12, y: 24 })).toEqual({
      type: 'addNode',
      args: {
        id: 'n_1',
        type: 'service',
        name: getNodeType('service').label,
        position: { x: 12, y: 24 },
      },
    });
  });

  it('does not snap the corner it is given', () => {
    const command = newNodeCommand('n_1', 'service', { x: 5, y: 7 });

    expect(command).toMatchObject({ args: { position: { x: 5, y: 7 } } });
  });
});
