import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { dropNoteEdges } from './drop-note-edges';

/** Nodes a, b (take edges), n (a note), u (a type the registry does not know). */
function base(): SchemaFile {
  return blankSchema({
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'n', type: 'note', name: 'N' },
      { id: 'u', type: 'mystery', name: 'U' },
    ],
    edges: [
      { id: 'ok1', type: 'http', from: { node: 'a' }, to: { node: 'b' } },
      { id: 'toNote', type: 'http', from: { node: 'a' }, to: { node: 'n' } },
      { id: 'fromNote', type: 'grpc', from: { node: 'n' }, to: { node: 'b' } },
      { id: 'loopNote', type: 'async', from: { node: 'n' }, to: { node: 'n' } },
      { id: 'toUnknown', type: 'http', from: { node: 'a' }, to: { node: 'u' } },
      { id: 'ok2', type: 'http', from: { node: 'b' }, to: { node: 'a' }, name: 'back' },
    ],
    layout: {
      nodes: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 }, n: { x: 3, y: 3 }, u: { x: 4, y: 4 } },
      edges: {
        ok1: { waypoints: [] },
        toNote: { waypoints: [{ x: 5, y: 5 }] },
        fromNote: { waypoints: [] },
        loopNote: { waypoints: [{ x: 6, y: 6 }] },
        toUnknown: { waypoints: [{ x: 7, y: 7 }] },
        ok2: { waypoints: [{ x: 8, y: 8 }] },
      },
    },
  });
}

describe('dropNoteEdges', () => {
  it('removes the edges into, out of and looping at a note, and counts them', () => {
    const { schema, removed } = dropNoteEdges(base());

    expect(removed).toBe(3);
    expect(schema.edges.map((edge) => edge.id)).toEqual(['ok1', 'toUnknown', 'ok2']);
  });

  it('removes the layout entries of the removed edges only, and keeps the other layout as it was', () => {
    const source = base();
    const { schema } = dropNoteEdges(source);

    expect(Object.keys(schema.layout.edges)).toEqual(['ok1', 'toUnknown', 'ok2']);
    expect(schema.layout.edges['ok2']).toBe(source.layout.edges['ok2']);
    expect(schema.layout.nodes).toEqual(source.layout.nodes);
    expect(schema.nodes).toBe(source.nodes);
  });

  it('keeps an edge at a node of an unknown type: the registry says it takes edges', () => {
    const { schema, removed } = dropNoteEdges(base());

    expect(schema.edges.find((edge) => edge.id === 'toUnknown')).toBeDefined();
    expect(removed).toBe(3);
  });

  it('keeps the node itself, and everything else of the file, unknown keys included', () => {
    const source = { ...base(), future: { a: 1 } } as SchemaFile;

    source.layout = { ...source.layout, extra: 1 } as SchemaFile['layout'];
    const { schema } = dropNoteEdges(source);

    expect(schema.nodes.map((node) => node.id)).toEqual(['a', 'b', 'n', 'u']);
    expect(schema).toMatchObject({ future: { a: 1 }, id: 'sch_1', name: 'Overview' });
    expect(schema.layout).toMatchObject({ extra: 1 });
    expect(Object.keys(schema)).toEqual(Object.keys(source));
  });

  it('does not change its argument', () => {
    const source = base();
    const before = structuredClone(source);

    dropNoteEdges(source);
    expect(source).toEqual(before);
  });

  it('returns the same object when no edge is at a note', () => {
    const source = base();

    source.edges = source.edges.filter(
      (edge) => edge.id.startsWith('ok') || edge.id === 'toUnknown',
    );
    const result = dropNoteEdges(source);

    expect(result.removed).toBe(0);
    expect(result.schema).toBe(source);
  });

  it('returns the same object for a schema with a note and no edges, and for an empty one', () => {
    const lone = blankSchema({ nodes: [{ id: 'n', type: 'note', name: 'N' }] });

    expect(dropNoteEdges(lone).removed).toBe(0);
    expect(dropNoteEdges(lone).schema).toBe(lone);
    const empty = blankSchema();

    expect(dropNoteEdges(empty).schema).toBe(empty);
  });

  it('does not touch an edge to a node that does not exist (not a note)', () => {
    const source = blankSchema({
      nodes: [{ id: 'a', type: 'client', name: 'A' }],
      edges: [{ id: 'dangling', type: 'http', from: { node: 'a' }, to: { node: 'ghost' } }],
    });

    expect(dropNoteEdges(source).schema).toBe(source);
  });

  it('is idempotent', () => {
    const once = dropNoteEdges(base());
    const twice = dropNoteEdges(once.schema);

    expect(twice.removed).toBe(0);
    expect(twice.schema).toBe(once.schema);
  });

  describe('ids that are keys of Object.prototype', () => {
    const KEYS = ['constructor', 'toString', 'hasOwnProperty', '__proto__'];

    it.each(KEYS)('a note node with the id "%s" is an ordinary note', (id) => {
      // JSON.parse, as the parser gets it: "__proto__" becomes an own key
      const source = JSON.parse(
        JSON.stringify({
          ...blankSchema(),
          nodes: [
            { id: 'a', type: 'client', name: 'A' },
            { id, type: 'note', name: 'N' },
          ],
          edges: [
            { id: 'k', type: 'http', from: { node: 'a' }, to: { node: id } },
            { id: 'keep', type: 'http', from: { node: 'a' }, to: { node: 'a' } },
          ],
          layout: { nodes: {}, edges: { k: { waypoints: [] }, keep: { waypoints: [] } } },
        }),
      ) as SchemaFile;
      const { schema, removed } = dropNoteEdges(source);

      expect(removed).toBe(1);
      expect(schema.edges.map((edge) => edge.id)).toEqual(['keep']);
      expect(Object.keys(schema.layout.edges)).toEqual(['keep']);
    });

    it.each(KEYS)('an edge "%s" at a note goes with its own layout entry only', (id) => {
      const source = JSON.parse(
        `{"formatVersion":1,"id":"s","kind":"architecture","name":"S",
          "nodes":[{"id":"a","type":"client","name":"A"},{"id":"n","type":"note","name":"N"}],
          "edges":[{"id":${JSON.stringify(id)},"type":"http","from":{"node":"a"},"to":{"node":"n"}},
                   {"id":"keep","type":"http","from":{"node":"a"},"to":{"node":"a"}}],
          "layout":{"nodes":{},"edges":{${JSON.stringify(id)}:{"waypoints":[]},"keep":{"waypoints":[]}}}}`,
      ) as SchemaFile;
      const { schema, removed } = dropNoteEdges(source);

      expect(removed).toBe(1);
      expect(Object.keys(schema.layout.edges)).toEqual(['keep']);
      expect(Object.getPrototypeOf(schema.layout.edges)).toBe(Object.prototype);
    });

    it('an own "__proto__" layout entry of a kept edge survives the copy as an own key', () => {
      const source = JSON.parse(
        `{"formatVersion":1,"id":"s","kind":"architecture","name":"S",
          "nodes":[{"id":"a","type":"client","name":"A"},{"id":"n","type":"note","name":"N"}],
          "edges":[{"id":"x","type":"http","from":{"node":"a"},"to":{"node":"n"}},
                   {"id":"__proto__","type":"http","from":{"node":"a"},"to":{"node":"a"}}],
          "layout":{"nodes":{},"edges":{"x":{"waypoints":[]},"__proto__":{"waypoints":[{"x":1,"y":2}]}}}}`,
      ) as SchemaFile;
      const { schema } = dropNoteEdges(source);

      expect(Object.keys(schema.layout.edges)).toEqual(['__proto__']);
      expect(Object.getPrototypeOf(schema.layout.edges)).toBe(Object.prototype);
    });
  });
});
