import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '../../../model';
import { newNodePosition } from './add-node';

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

// The grid step is 12, the node is 184 x 64, the note 184 x 88.
describe('newNodePosition', () => {
  const center = { x: 500, y: 500 };

  it('centres an ordinary node by its height 64', () => {
    // x: 500 - 92 = 408 = 34 * 12; y: 500 - 32 = 468 = 39 * 12
    expect(newNodePosition(emptySchema(), center, 'service')).toEqual({ x: 408, y: 468 });
  });

  it('centres a note by its height 88', () => {
    // x: 408; y: 500 - 44 = 456 = 38 * 12
    expect(newNodePosition(emptySchema(), center, 'note')).toEqual({ x: 408, y: 456 });
  });

  it('moves diagonally by two grid steps off an occupied place', () => {
    const schema = emptySchema({ n1: { x: 408, y: 456 } });
    expect(newNodePosition(schema, center, 'note')).toEqual({ x: 432, y: 480 });
  });
});
