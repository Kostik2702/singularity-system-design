import { describe, expect, it } from 'vitest';
import { parseProjectFile, parseSchemaFile } from './parse';

// Example copied from docs/concept-and-poc-plan.md §6.
const specExample = () => ({
  formatVersion: 1,
  id: 'sch_8fk2m1',
  kind: 'architecture',
  name: 'Обзор системы',
  nodes: [
    { id: 'n_ui', type: 'client', name: 'Chat UI' },
    {
      id: 'n_srv',
      type: 'service',
      name: 'Chat Server',
      description: 'Держит соединения с клиентами',
      props: { tech: 'Go' },
    },
  ],
  edges: [
    {
      id: 'e_ws',
      type: 'websocket',
      from: { node: 'n_ui' },
      to: { node: 'n_srv' },
      name: 'Обмен сообщениями',
    },
  ],
  layout: {
    nodes: { n_ui: { x: 72, y: 268 }, n_srv: { x: 360, y: 268 } },
    edges: { e_ws: { waypoints: [] } },
  },
});

function errorsOf(input: unknown) {
  const r = parseSchemaFile(input);
  if (r.ok) throw new Error('expected parse to fail');
  return r.errors;
}

describe('parseSchemaFile', () => {
  it('accepts the spec example unchanged, with no warnings', () => {
    const r = parseSchemaFile(specExample());
    expect(r).toEqual({ ok: true, data: specExample(), warnings: [] });
  });

  it('keeps unknown keys at every level', () => {
    const f = specExample() as Record<string, unknown> & ReturnType<typeof specExample>;
    f.futureTop = 1;
    Object.assign(f.nodes[0]!, { futureNode: 'a' });
    Object.assign(f.edges[0]!, { contracts: [1] });
    Object.assign(f.edges[0]!.from, { port: 'p1', futureEnd: true });
    Object.assign(f.layout, { futureLayout: 2 });
    Object.assign(f.layout.nodes.n_ui, { futurePos: 3 });
    Object.assign(f.layout.edges.e_ws, { futureEdgeLayout: 4 });
    const r = parseSchemaFile(f);
    expect(r.ok && r.data).toEqual(f);
  });

  it('accepts arbitrary type and kind strings', () => {
    const f = specExample();
    f.kind = 'sequence-diagram';
    f.nodes[0]!.type = 'something-unknown';
    f.edges[0]!.type = '';
    expect(parseSchemaFile(f).ok).toBe(true);
  });

  it('reports a missing required field with its path', () => {
    const f = specExample();
    delete (f.nodes[1] as { name?: string }).name;
    const errors = errorsOf(f);
    expect(errors.map((e) => e.path)).toEqual(['nodes[1].name']);
  });

  it('reports a wrongly typed nested field with its path', () => {
    const f = specExample() as unknown as { layout: { nodes: Record<string, { x: unknown }> } };
    f.layout.nodes.n_ui!.x = 'left';
    expect(errorsOf(f).map((e) => e.path)).toEqual(['layout.nodes.n_ui.x']);
  });

  it('rejects an unsupported formatVersion value at this level', () => {
    const f = { ...specExample(), formatVersion: 2 };
    expect(errorsOf(f).map((e) => e.path)).toEqual(['formatVersion']);
  });

  it('rejects an id shared by a node and an edge, pointing at the second use', () => {
    const f = specExample();
    f.edges[0]!.id = 'n_ui';
    const errors = errorsOf(f);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.path).toBe('edges[0].id');
    expect(errors[0]!.message).toContain('nodes[0].id');
  });

  it('rejects a repeated node id', () => {
    const f = specExample();
    f.nodes[1]!.id = 'n_ui';
    // n_srv no longer exists, so the edge end is reported too.
    expect(errorsOf(f).map((e) => e.path)).toEqual(['nodes[1].id', 'edges[0].to.node']);
  });

  it('rejects an edge pointing at a missing node, per end', () => {
    const f = specExample();
    f.edges[0]!.to = { node: 'n_gone' };
    f.edges[0]!.from = { node: 'n_gone2' };
    expect(errorsOf(f).map((e) => e.path)).toEqual(['edges[0].from.node', 'edges[0].to.node']);
  });

  it('drops layout entries of unknown elements with a warning, not an error', () => {
    const f = specExample();
    Object.assign(f.layout.nodes, { n_ghost: { x: 1, y: 2 } });
    Object.assign(f.layout.edges, { e_ghost: { waypoints: [] } });
    const r = parseSchemaFile(f);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toEqual(specExample());
    expect(r.warnings.map((w) => w.path)).toEqual(['layout.nodes.n_ghost', 'layout.edges.e_ghost']);
  });

  it('does not accept a node id used in layout.edges (kinds are not mixed)', () => {
    const f = specExample();
    Object.assign(f.layout.edges, { n_ui: { waypoints: [] } });
    const r = parseSchemaFile(f);
    expect(r.ok && r.warnings.map((w) => w.path)).toEqual(['layout.edges.n_ui']);
  });

  it.each([null, 'text', 42, [], {}])('rejects non-file input %j', (input) => {
    expect(parseSchemaFile(input).ok).toBe(false);
  });
});

const projectExample = () => ({
  formatVersion: 1,
  id: 'prj_a1',
  name: 'Chat',
  createdAt: '2026-12-06T10:00:00Z',
  updatedAt: '2026-12-06T10:00:00Z',
  schemas: [{ id: 'sch_8fk2m1', file: 'schemas/system-overview.json', name: 'Обзор системы' }],
});

describe('parseProjectFile', () => {
  it('accepts a project and keeps unknown keys, including in schema entries', () => {
    const p = projectExample();
    Object.assign(p, { future: 1 });
    Object.assign(p.schemas[0]!, { icon: 'x' });
    const r = parseProjectFile(p);
    expect(r).toEqual({ ok: true, data: p, warnings: [] });
  });

  it('keeps the order of schemas', () => {
    const p = projectExample();
    p.schemas.unshift({ id: 'sch_b', file: 'schemas/b.json', name: 'B' });
    const r = parseProjectFile(p);
    expect(r.ok && r.data.schemas.map((s) => s.id)).toEqual(['sch_b', 'sch_8fk2m1']);
  });

  it('reports a missing field inside a schemas entry with its path', () => {
    const p = projectExample();
    delete (p.schemas[0] as { file?: string }).file;
    const r = parseProjectFile(p);
    expect(!r.ok && r.errors.map((e) => e.path)).toEqual(['schemas[0].file']);
  });

  it('reports a missing top-level field', () => {
    const p = projectExample();
    delete (p as { name?: string }).name;
    const r = parseProjectFile(p);
    expect(!r.ok && r.errors.map((e) => e.path)).toEqual(['name']);
  });
});
