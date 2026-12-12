import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '../../../model';
import { addNodeCommand } from './add-node';

function emptySchema(taken: Record<string, { x: number; y: number }> = {}): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'Test',
    nodes: Object.keys(taken).map((id) => ({ id, type: 'service', name: id })),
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

  it('moves diagonally by two grid steps off a node it would cover, until it covers none', () => {
    // the node is 64 high: the first shift of 24 that clears it in y is 3 steps (72)
    const schema = emptySchema({ n1: { x: 408, y: 456 } });
    expect(addedAt(addNodeCommand(schema, center, 'note')).position).toEqual({ x: 480, y: 528 });
  });

  it('moves off a node that is only partly under the new one, not just off the same corner', () => {
    const schema = emptySchema({ n1: { x: 420, y: 470 } });
    const position = addedAt(addNodeCommand(schema, center, 'service')).position;
    expect(position).toEqual({ x: 408 + 72, y: 468 + 72 });
  });

  it('keeps moving while the next place is covered too', () => {
    const schema = emptySchema({ n1: { x: 408, y: 456 }, n2: { x: 432, y: 480 } });
    expect(addedAt(addNodeCommand(schema, center, 'note')).position).toEqual({ x: 504, y: 552 });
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
      { x: 548, y: 548 },
      { x: 572, y: 572 },
    ]);
    expect(args.position).toEqual({ x: 572, y: 572 });
  });

  it('gives up shifting when the corner cannot move on (the edge of the view)', () => {
    const schema = emptySchema({ n1: { x: 60, y: 24 } });
    const cornerAt = vi.fn(() => ({ x: 60, y: 24 }));
    const args = addedAt(addNodeCommand(schema, center, 'service', cornerAt));
    expect(args.position).toEqual({ x: 60, y: 24 });
    expect(cornerAt.mock.calls.length).toBeGreaterThan(1);
    expect(cornerAt.mock.calls.length).toBeLessThan(100);
  });

  it('in a view too tight for a free place, six adds in a row give six different corners', () => {
    // 120 x 24 of room: every try is clamped onto places that are all covered after a few adds
    const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
    const cornerAt = (c: { x: number; y: number }) => ({
      x: clamp(c.x, 96, 216),
      y: clamp(c.y, 96, 120),
    });
    const schema = emptySchema();
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const args = addedAt(addNodeCommand(schema, { x: 0, y: 0 }, 'service', cornerAt));
      schema.nodes.push({ id: `n${i}`, type: 'service', name: 'x' });
      schema.layout.nodes[`n${i}`] = args.position;
      seen.add(`${args.position.x},${args.position.y}`);
    }
    expect(seen.size).toBe(6);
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
