// @vitest-environment node
// A file with a reserved id is refused with a clear error and stays byte for byte as it was.
import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  createProject,
  createSchema,
  listProjects,
  loadSchema,
  openProject,
  renameSchema,
  saveSchema,
} from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';

const ROOT = '/projects';
const RESERVED = ['constructor', 'prototype', '__proto__'];

async function setup() {
  const storage = new MemoryStorage();
  const project = unwrap(await createProject(storage, { root: ROOT, name: 'Chat' }));
  const { project: projectWithSchema, schema } = unwrap(
    await createSchema({ adapter: storage, project }, 'S1'),
  );

  return { storage, project: projectWithSchema, schema };
}

function badSchema(id: string, role: 'node' | 'edge', schemaId: string) {
  const text = JSON.stringify(
    {
      formatVersion: 1,
      id: schemaId,
      kind: 'architecture',
      name: 'Bad',
      nodes: [
        { id: role === 'node' ? id : 'n_a', type: 'service', name: 'A' },
        { id: 'n_b', type: 'service', name: 'B' },
      ],
      edges: [
        {
          id: role === 'edge' ? id : 'e_1',
          type: 'http',
          from: { node: role === 'node' ? id : 'n_a' },
          to: { node: 'n_b' },
        },
      ],
      layout: { nodes: {}, edges: {} },
    },
    null,
    2,
  );

  return `${text}\n`;
}

describe('a file with a reserved id is rejected and stays byte for byte unchanged', () => {
  for (const id of RESERVED.filter((reserved) => reserved !== '__proto__')) {
    for (const role of ['node', 'edge'] as const) {
      it(`${role === 'node' ? 'node' : 'edge'} id "${id}": loadSchema gives corrupt with reserved_id, rename is refused, both files are unchanged`, async () => {
        const { storage, project, schema } = await setup();
        const entry = project.manifest.schemas[0]!;
        const path = storage.join(project.dir, entry.file);
        const bad = badSchema(id, role, schema.id);

        await storage.writeText(path, bad);
        const manifestPath = storage.join(project.dir, 'project.json');
        const manifestBefore = await storage.readText(manifestPath);
        const filesBefore = (await storage.list(storage.join(project.dir, 'schemas'))).map(
          (listedEntry) => listedEntry.name,
        );

        const sheet = await loadSchema(storage, project, schema.id);

        expect(sheet.ok).toBe(false);

        if (sheet.ok) {
          return;
        }

        expect(sheet.error.code).toBe('corrupt');
        const formatErrors = (
          sheet.error as { formatErrors?: { code: string; message: string; path?: string }[] }
        ).formatErrors!;

        expect(
          formatErrors.some(
            (listedEntry) =>
              listedEntry.code === 'reserved_id' && listedEntry.message.includes(`"${id}"`),
          ),
        ).toBe(true);

        const renamed = await renameSchema(
          { adapter: storage, project },
          { schemaId: schema.id, name: 'Renamed' },
        );

        expect(renamed.ok).toBe(false);
        expect(await storage.readText(path)).toBe(bad);
        expect(await storage.readText(manifestPath)).toBe(manifestBefore);
        const files = (await storage.list(storage.join(project.dir, 'schemas'))).map(
          (listedEntry) => listedEntry.name,
        );

        expect(files).toEqual(filesBefore);
        expect(files.length).toBe(1);
      });
    }
  }

  it('control: the same seeding with an ordinary id loads (the seeding is not what refuses)', async () => {
    const { storage, project, schema } = await setup();
    const path = storage.join(project.dir, project.manifest.schemas[0]!.file);

    await storage.writeText(path, badSchema('n_ok', 'node', schema.id));
    expect((await loadSchema(storage, project, schema.id)).ok).toBe(true);
  });

  it('control: the same seeding with ids toString, hasOwnProperty, __defineGetter__, valueOf loads and saves back without loss', async () => {
    for (const id of ['toString', 'hasOwnProperty', '__defineGetter__', 'valueOf']) {
      const { storage, project, schema } = await setup();
      const path = storage.join(project.dir, project.manifest.schemas[0]!.file);

      await storage.writeText(path, badSchema(id, 'node', schema.id));
      const loaded = unwrap(await loadSchema(storage, project, schema.id));

      expect(loaded.nodes[0]!.id).toBe(id);
      unwrap(await saveSchema({ adapter: storage, project }, loaded));
      const again = unwrap(await loadSchema(storage, project, schema.id));

      expect(again).toEqual(loaded);
    }
  });

  it('a schema file whose own top-level id is "constructor" (the entry id differs): corrupt, does not open', async () => {
    const { storage, project, schema } = await setup();
    const path = storage.join(project.dir, project.manifest.schemas[0]!.file);

    await storage.writeText(path, badSchema('n_ok', 'node', 'constructor'));
    const sheet = await loadSchema(storage, project, schema.id);

    expect(sheet.ok).toBe(false);
  });

  for (const id of RESERVED.filter((reserved) => reserved !== '__proto__')) {
    it(`project.json with schema id "${id}": openProject and listProjects report corrupt, the file is unchanged`, async () => {
      const { storage, project } = await setup();
      const manifestPath = storage.join(project.dir, 'project.json');
      const doc = JSON.parse(await storage.readText(manifestPath)) as { schemas: { id: string }[] };

      doc.schemas[0]!.id = id;
      const text = `${JSON.stringify(doc, null, 2)}\n`;

      await storage.writeText(manifestPath, text);
      const reopened = await openProject(storage, project.dir);

      expect(reopened.ok).toBe(false);

      if (!reopened.ok) {
        expect(reopened.error.code).toBe('corrupt');
      }

      const list = unwrap(await listProjects(storage, ROOT));

      expect(list.length).toBe(1);
      expect('error' in list[0]!).toBe(true);
      expect(await storage.readText(manifestPath)).toBe(text);
    });
  }

  it('the project\'s own id "constructor" is not reserved: it is never a key, the project opens and schemas are created', async () => {
    const { storage, project } = await setup();
    const manifestPath = storage.join(project.dir, 'project.json');
    const doc = JSON.parse(await storage.readText(manifestPath)) as { id: string };

    doc.id = 'constructor';
    await storage.writeText(manifestPath, `${JSON.stringify(doc, null, 2)}\n`);
    const reopened = await openProject(storage, project.dir);

    // Ids of nodes, edges and schemas are reserved; the id of the project is never used as a key.
    expect(reopened.ok).toBe(true);
    const next = unwrap(reopened);
    const secondSchema = unwrap(await createSchema({ adapter: storage, project: next }, 'S2'));

    expect(secondSchema.schema.id.startsWith('sch_')).toBe(true);
  });
});
