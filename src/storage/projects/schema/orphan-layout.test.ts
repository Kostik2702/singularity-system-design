import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema, renameSchema } from '@/storage/projects/projects';

/** A schema with one node; `nodes` and `edges` are ids of `layout` entries added to it, as raw JSON keys. */
async function setup(nodes: string[], edges: string[] = []) {
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  const made = await createSchema({ adapter: storage, project: created.value }, 'Alpha');

  if (!made.ok) {
    throw new Error('setup');
  }

  const { project, schema } = made.value;
  const entry = project.manifest.schemas[0]!;
  const path = storage.join(project.dir, ...entry.file.split('/'));
  const record = (ids: string[], value: string) => ids.map((id) => `"${id}": ${value}`).join(',');
  const file = JSON.parse(await storage.readText(path)) as Record<string, unknown>;

  file.nodes = [{ id: 'a', type: 'client', name: 'A' }];
  file.layout = 'LAYOUT';
  const layout = `{"nodes": {${record(['a', ...nodes], '{"x": 1, "y": 1}')}}, "edges": {${record(edges, '{"waypoints": []}')}}}`;

  await storage.writeText(path, JSON.stringify(file).replace('"LAYOUT"', layout));

  return { storage, project, id: schema.id, path };
}

describe('loadSchema tells how many entries of `layout` it left out (SSD-186)', () => {
  it('counts both sections together, one id in both twice; the schema comes without them', async () => {
    const { storage, project, id } = await setup(['gone', 'other'], ['gone']);
    const loaded = await loadSchema(storage, project, id);

    expect(loaded).toMatchObject({ ok: true, orphanLayout: 3 });
    expect(loaded.ok && loaded.value.layout).toEqual({ nodes: { a: { x: 1, y: 1 } }, edges: {} });
  });

  it.each(['constructor', 'prototype'])('an entry "%s" of nothing is one of them', async (word) => {
    const { storage, project, id } = await setup([word]);

    expect(await loadSchema(storage, project, id)).toMatchObject({ ok: true, orphanLayout: 1 });
  });

  it('"__proto__" closes the file as before, with no number', async () => {
    const { storage, project, id } = await setup(['__proto__']);
    const loaded = await loadSchema(storage, project, id);

    expect(loaded).toMatchObject({ ok: false, error: { code: 'corrupt' } });
    expect(loaded).not.toHaveProperty('orphanLayout');
  });

  it('says nothing when every entry has its node', async () => {
    const { storage, project, id } = await setup([]);
    const loaded = await loadSchema(storage, project, id);

    expect(loaded.ok).toBe(true);
    expect(loaded).not.toHaveProperty('orphanLayout');
  });

  it('the file keeps them until it is written: a renaming writes it without them', async () => {
    const { storage, project, id, path } = await setup(['gone']);
    const before = await storage.readText(path);

    expect(await loadSchema(storage, project, id)).toMatchObject({ orphanLayout: 1 });
    expect(await storage.readText(path)).toBe(before);

    const renamed = await renameSchema(
      { adapter: storage, project },
      { schemaId: id, name: 'Beta' },
    );

    if (!renamed.ok) {
      throw new Error('rename');
    }

    const loaded = await loadSchema(storage, renamed.value, id);

    expect(loaded.ok).toBe(true);
    expect(loaded).not.toHaveProperty('orphanLayout');
  });
});
