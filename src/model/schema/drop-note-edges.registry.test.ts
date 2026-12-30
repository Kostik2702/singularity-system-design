// Registry contract of dropNoteEdges (from the SSD-272 acceptance): decision table, single count, takesEdges from the registry. Expectations by hand.
import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';

// The registry decides; the test flips it so that "note" takes edges and "service" does not.
// A comparison with the literal 'note' would keep the service edges and drop the note ones.
const flipped = vi.hoisted(() => ({ on: false }));

vi.mock('@/model/registry', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/model/registry')>();

  return {
    ...original,
    getNodeType: (key: string) => {
      const nodeType = original.getNodeType(key);

      if (!flipped.on) {
        return nodeType;
      }

      if (key === 'note') {
        return { ...nodeType, canTakeEdges: true };
      }

      if (key === 'service') {
        return { ...nodeType, canTakeEdges: false };
      }

      return nodeType;
    },
  };
});

const { dropNoteEdges } = await import('./drop-note-edges');

function sheetOf(edges: [string, string, string][]): SchemaFile {
  return blankSchema({
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 's', type: 'service', name: 'S' },
      { id: 'n', type: 'note', name: 'N' },
      { id: 'm', type: 'note', name: 'M' },
    ],
    edges: edges.map(([id, from, to]) => ({
      id,
      type: 'http',
      from: { node: from },
      to: { node: to },
    })),
    layout: {
      nodes: { a: { x: 0, y: 0 }, s: { x: 1, y: 1 }, n: { x: 2, y: 2 }, m: { x: 3, y: 3 } },
      edges: Object.fromEntries(edges.map(([id], i) => [id, { waypoints: [{ x: i, y: i }] }])),
    },
  });
}

describe('SSD-272 dropNoteEdges decision table', () => {
  it.each([
    ['a', 's', 0],
    ['n', 's', 1],
    ['a', 'n', 1],
    ['n', 'm', 1],
    ['n', 'n', 1],
  ] as const)('edge %s -> %s removes %i', (from, to, count) => {
    const { schema, removed } = dropNoteEdges(sheetOf([['e', from, to]]));

    expect(removed).toBe(count);
    expect(schema.edges).toHaveLength(1 - count);
    expect(Object.keys(schema.layout.edges)).toHaveLength(1 - count);
  });

  it('note-to-note plus loop plus a kept edge: 2 removed, the kept edge and its waypoints stay byte-equal', () => {
    const source = sheetOf([
      ['k1', 'a', 's'],
      ['nm', 'n', 'm'],
      ['nn', 'n', 'n'],
      ['k2', 's', 'a'],
    ]);
    const { schema, removed } = dropNoteEdges(source);

    expect(removed).toBe(2);
    const want = {
      ...source,
      edges: [source.edges[0], source.edges[3]],
      layout: {
        nodes: source.layout.nodes,
        edges: { k1: { waypoints: [{ x: 0, y: 0 }] }, k2: { waypoints: [{ x: 3, y: 3 }] } },
      },
    };

    expect(JSON.stringify(schema)).toBe(JSON.stringify(want));
  });

  it('the note node and its layout stay', () => {
    const { schema } = dropNoteEdges(sheetOf([['e', 'a', 'n']]));

    expect(schema.nodes.map((node) => node.id)).toEqual(['a', 's', 'n', 'm']);
    expect(schema.layout.nodes['n']).toEqual({ x: 2, y: 2 });
  });

  it('a layout entry of an edge that does not exist is left as it is', () => {
    const source = sheetOf([['e', 'a', 'n']]);

    source.layout.edges['orphan'] = { waypoints: [] };
    const { schema } = dropNoteEdges(source);

    expect(Object.keys(schema.layout.edges)).toEqual(['orphan']);
  });

  it('edge id "__proto__" at a note is removed and Object.prototype stays clean', () => {
    const source = sheetOf([['k', 'a', 's']]);

    source.edges.push({ id: '__proto__', type: 'http', from: { node: 'a' }, to: { node: 'n' } });
    Object.defineProperty(source.layout.edges, '__proto__', {
      value: { waypoints: [] },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    const { schema, removed } = dropNoteEdges(source);

    expect(removed).toBe(1);
    expect(Object.prototype.hasOwnProperty.call(schema.layout.edges, '__proto__')).toBe(false);
    expect(Object.keys(schema.layout.edges)).toEqual(['k']);
    expect(({} as Record<string, unknown>)['waypoints']).toBeUndefined();
  });

  it('the registry decides, not the type name', () => {
    flipped.on = true;

    try {
      const { schema, removed } = dropNoteEdges(
        sheetOf([
          ['as', 'a', 's'],
          ['an', 'a', 'n'],
        ]),
      );

      expect(removed).toBe(1);
      expect(schema.edges.map((edge) => edge.id)).toEqual(['an']);
    } finally {
      flipped.on = false;
    }
  });
});
