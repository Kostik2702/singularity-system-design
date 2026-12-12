import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '../../../model';
import { addNodeCommand } from './add-node';

function emptySchema(taken: Record<string, { x: number; y: number }> = {}): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'Test',
    nodes: [],
    edges: [],
    layout: { nodes: taken, edges: {} },
  };
}

function addedAt(command: ReturnType<typeof addNodeCommand>) {
  if (command?.type !== 'addNode') throw new Error('not an addNode command');
  return command.args;
}

// The grid step is 12, the node is 184 x 64, the note 184 x 88.
describe('addNodeCommand', () => {
  const center = { x: 500, y: 500 };

  it('centres an ordinary node by its height 64, named by its type', () => {
    // x: 500 - 92 = 408 = 34 * 12; y: 500 - 32 = 468 = 39 * 12
    const args = addedAt(addNodeCommand(emptySchema(), center, 'service'));
    expect(args).toMatchObject({ type: 'service', name: 'Service', position: { x: 408, y: 468 } });
    expect(args.id).toMatch(/^n_[a-z0-9]{8}$/);
  });

  it('centres a note by its height 88', () => {
    // x: 408; y: 500 - 44 = 456 = 38 * 12
    expect(addedAt(addNodeCommand(emptySchema(), center, 'note')).position).toEqual({
      x: 408,
      y: 456,
    });
  });

  it('moves diagonally by two grid steps off an occupied place', () => {
    const schema = emptySchema({ n1: { x: 408, y: 456 } });
    expect(addedAt(addNodeCommand(schema, center, 'note')).position).toEqual({ x: 432, y: 480 });
  });

  it('keeps moving while the next place is occupied too', () => {
    const schema = emptySchema({ n1: { x: 408, y: 456 }, n2: { x: 432, y: 480 } });
    expect(addedAt(addNodeCommand(schema, center, 'note')).position).toEqual({ x: 456, y: 504 });
  });

  it('puts the node at the corner `cornerAt` gives for the centre and the type', () => {
    const cornerAt = vi.fn(() => ({ x: 60, y: 24 }));
    const args = addedAt(addNodeCommand(emptySchema(), center, 'note', cornerAt));
    expect(cornerAt).toHaveBeenCalledExactlyOnceWith(center, 'note');
    expect(args.position).toEqual({ x: 60, y: 24 });
  });

  it('shifts the centre, not the corner, off an occupied place, so that `cornerAt` has its say again', () => {
    const cornerAt = vi.fn((c: { x: number; y: number }) => ({ x: c.x, y: c.y }));
    const schema = emptySchema({ n1: { x: 500, y: 500 } });
    const args = addedAt(addNodeCommand(schema, center, 'service', cornerAt));
    expect(cornerAt.mock.calls.map(([c]) => c)).toEqual([
      { x: 500, y: 500 },
      { x: 524, y: 524 },
    ]);
    expect(args.position).toEqual({ x: 524, y: 524 });
  });

  it('gives up shifting when the corner cannot move on (the edge of the view)', () => {
    const schema = emptySchema({ n1: { x: 60, y: 24 } });
    const cornerAt = vi.fn(() => ({ x: 60, y: 24 }));
    const args = addedAt(addNodeCommand(schema, center, 'service', cornerAt));
    expect(args.position).toEqual({ x: 60, y: 24 });
    expect(cornerAt.mock.calls.length).toBeGreaterThan(1);
    expect(cornerAt.mock.calls.length).toBeLessThan(100);
  });

  it('gives every node its own id', () => {
    const first = addedAt(addNodeCommand(emptySchema(), center, 'service'));
    const second = addedAt(addNodeCommand(emptySchema(), center, 'service'));
    expect(first.id).not.toBe(second.id);
  });

  it('adds nothing for a type that is not in the registry', () => {
    expect(addNodeCommand(emptySchema(), center, 'no-such-type')).toBeNull();
    expect(addNodeCommand(emptySchema(), center, '')).toBeNull();
  });
});
