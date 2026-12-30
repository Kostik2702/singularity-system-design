import { enablePatches, produce, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ModelOpErrorCode } from '@/common/types/model/operation-error';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { abcSchema } from '@/model/fixtures';
import { parseSchemaFile } from '@/model/schema/parse';
import { ModelError, addEdge, updateNode } from './index';

/** A, b, c of `abcSchema` and a note `nt`; `l1` is a loop on b, e2 has a bend point. */
function withNote(): SchemaFile {
  const schema = abcSchema();

  schema.nodes.push({ id: 'nt', type: 'note', name: 'Remember' });
  schema.layout.nodes['nt'] = { x: 7, y: 8 };
  schema.edges.push({ id: 'l1', type: 'http', from: { node: 'b' }, to: { node: 'b' } });
  schema.layout.edges['l1'] = { waypoints: [{ x: 1, y: 1 }] };

  return schema;
}

function expectRejected(code: ModelOpErrorCode, op: (draft: SchemaFile) => void) {
  const source = withNote();
  const before = structuredClone(source);
  let caught: unknown;

  try {
    produce(source, op);
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(ModelError);
  expect((caught as ModelError).code).toBe(code);
  expect(source).toEqual(before);
  // On a plain object nothing is written before the throw
  const plain = structuredClone(before);

  expect(() => op(plain)).toThrow(ModelError);
  expect(plain).toEqual(before);
}

enablePatches();

describe('addEdge: a note takes no edges', () => {
  it('rejects a note as the start, as the end and as both (a loop)', () => {
    expectRejected('note_edge', (draft) =>
      addEdge(draft, { id: 'x', type: 'http', from: 'nt', to: 'a' }),
    );
    expectRejected('note_edge', (draft) =>
      addEdge(draft, { id: 'x', type: 'http', from: 'a', to: 'nt' }),
    );
    expectRejected('note_edge', (draft) =>
      addEdge(draft, { id: 'x', type: 'http', from: 'nt', to: 'nt' }),
    );
  });

  it('is checked after invalid_id, duplicate_id and unknown_node', () => {
    expectRejected('invalid_id', (draft) =>
      addEdge(draft, { id: '', type: 't', from: 'nt', to: 'a' }),
    );
    expectRejected('duplicate_id', (draft) =>
      addEdge(draft, { id: 'e1', type: 't', from: 'nt', to: 'a' }),
    );
    expectRejected('unknown_node', (draft) =>
      addEdge(draft, { id: 'x', type: 't', from: 'nt', to: 'no' }),
    );
    expectRejected('unknown_node', (draft) =>
      addEdge(draft, { id: 'x', type: 't', from: 'no', to: 'nt' }),
    );
  });

  it('still takes every other type, also one the registry does not know', () => {
    const source = withNote();

    source.nodes.push({ id: 'odd', type: 'teleporter', name: 'Mystery' });
    source.layout.nodes['odd'] = { x: 0, y: 0 };
    const next = produce(source, (draft) => {
      addEdge(draft, { id: 'x1', type: 'http', from: 'a', to: 'odd' });
      addEdge(draft, { id: 'x2', type: 'http', from: 'odd', to: 'odd' });
    });

    expect(next.edges.map((edge) => edge.id).slice(-2)).toEqual(['x1', 'x2']);
  });
});

describe('updateNode: the type becomes a note', () => {
  const toNote = (schema: SchemaFile) => updateNode(schema, 'b', { type: 'note' });

  it('removes every edge of the node, in, out and loop, with their layout entries', () => {
    const next = produce(withNote(), toNote);

    expect(next.nodes.find((schemaNode) => schemaNode.id === 'b')?.type).toBe('note');
    expect(next.edges.map((edge) => edge.id)).toEqual(['e3']);
    expect(Object.keys(next.layout.edges)).toEqual(['e3']);
    // The node itself and the others stay
    expect(next.nodes.map((schemaNode) => schemaNode.id)).toEqual(['a', 'b', 'c', 'nt']);
    expect(next.layout.nodes['b']).toEqual({ x: 3, y: 4 });
  });

  it('is one operation: the same patch carries the type and the edges', () => {
    const source = withNote();
    const [next, patches, inverse] = produceWithPatches(source, toNote);

    expect(patches.some((patch) => patch.path[0] === 'edges')).toBe(true);
    expect(patches.some((patch) => patch.path[0] === 'nodes')).toBe(true);
    expect(inverse.length).toBeGreaterThan(0);
    expect(next).not.toBe(source);
  });

  it('works together with other fields of the patch', () => {
    const next = produce(withNote(), (draft) =>
      updateNode(draft, 'b', { type: 'note', name: ' Memo ', description: 'x' }),
    );
    const node = next.nodes.find((schemaNode) => schemaNode.id === 'b');

    expect(node).toMatchObject({ type: 'note', name: 'Memo', description: 'x' });
    expect(next.edges.map((edge) => edge.id)).toEqual(['e3']);
  });

  it('a node without edges changes its type and nothing else (no patch for the edge lists)', () => {
    const source = withNote();
    const [next, patches] = produceWithPatches(source, (draft) =>
      updateNode(draft, 'nt', { type: 'note', name: 'Again' }),
    );

    expect(patches.some((patch) => patch.path[0] === 'edges' || patch.path[0] === 'layout')).toBe(
      false,
    );
    expect(next.edges).toBe(source.edges);
    expect(next.layout).toBe(source.layout);
  });

  it('is all-or-nothing: a bad name leaves the type and the edges as they were', () => {
    expectRejected('empty_name', (draft) => updateNode(draft, 'b', { type: 'note', name: ' ' }));
    expectRejected('not_found', (draft) => updateNode(draft, 'nope', { type: 'note' }));
  });

  it('the result is a file that parses without errors and warnings', () => {
    const result = parseSchemaFile(produce(withNote(), toNote));

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.warnings).toEqual([]);
    }
  });

  it('a note that already holds an edge (an old file) loses it on the same patch', () => {
    const legacy = withNote();

    legacy.edges.push({ id: 'old', type: 'http', from: { node: 'nt' }, to: { node: 'a' } });
    legacy.layout.edges['old'] = { waypoints: [] };
    const next = produce(legacy, (draft) => updateNode(draft, 'nt', { type: 'note' }));

    expect(next.edges.map((edge) => edge.id)).toEqual(['e1', 'e2', 'e3', 'l1']);
    expect(next.layout.edges['old']).toBeUndefined();
  });
});

describe('updateNode: other type changes leave the edges alone', () => {
  it('note -> service keeps the edges of the node', () => {
    const legacy = withNote();

    legacy.edges.push({ id: 'old', type: 'http', from: { node: 'nt' }, to: { node: 'a' } });
    legacy.layout.edges['old'] = { waypoints: [] };
    const next = produce(legacy, (draft) => updateNode(draft, 'nt', { type: 'service' }));

    expect(next.edges).toEqual(legacy.edges);
    expect(next.layout.edges).toEqual(legacy.layout.edges);
  });

  it('service -> database and an unknown type keep the edges', () => {
    for (const type of ['database', 'teleporter']) {
      const source = withNote();
      const next = produce(source, (draft) => updateNode(draft, 'b', { type }));

      expect(next.edges).toEqual(source.edges);
      expect(next.layout).toEqual(source.layout);
    }
  });

  it('a patch without a type keeps the edges of a note', () => {
    const source = withNote();
    const next = produce(source, (draft) => updateNode(draft, 'b', { name: 'Renamed' }));

    expect(next.edges).toEqual(source.edges);
  });
});
