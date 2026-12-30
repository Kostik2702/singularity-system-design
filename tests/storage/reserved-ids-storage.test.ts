// @vitest-environment node
// SSD-190: хранилище вокруг парсера. Файл с зарезервированным id отклоняется понятной ошибкой и остаётся байт в байт прежним.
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
  const { project: p2, schema } = unwrap(await createSchema({ adapter: storage, project }, 'S1'));

  return { storage, project: p2, schema };
}

function badSchema(id: string, role: 'node' | 'edge', schemaId: string) {
  return (
    JSON.stringify(
      {
        formatVersion: 1,
        id: schemaId,
        kind: 'architecture',
        name: 'Bad',
        nodes:
          role === 'node'
            ? [
                { id, type: 'service', name: 'A' },
                { id: 'n_b', type: 'service', name: 'B' },
              ]
            : [
                { id: 'n_a', type: 'service', name: 'A' },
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
    ) + '\n'
  );
}

describe('SSD-190: файл с зарезервированным id отклоняется и остаётся байт в байт прежним', () => {
  for (const id of RESERVED.filter((reserved) => reserved !== '__proto__')) {
    for (const role of ['node', 'edge'] as const) {
      it(`id ${role === 'node' ? 'узла' : 'связи'} "${id}": loadSchema даёт corrupt с reserved_id, переименование отказывает, файл схемы и project.json не изменены`, async () => {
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

  it('контроль: тот же посев с обычным id загружается (отказывает не посев)', async () => {
    const { storage, project, schema } = await setup();
    const path = storage.join(project.dir, project.manifest.schemas[0]!.file);

    await storage.writeText(path, badSchema('n_ok', 'node', schema.id));
    expect((await loadSchema(storage, project, schema.id)).ok).toBe(true);
  });

  it('контроль: тот же посев с id toString, hasOwnProperty, __defineGetter__, valueOf загружается и сохраняется обратно без потерь', async () => {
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

  it('файл схемы, у которого собственный id верхнего уровня "constructor" (id записи другой): corrupt, не открывается', async () => {
    const { storage, project, schema } = await setup();
    const path = storage.join(project.dir, project.manifest.schemas[0]!.file);

    await storage.writeText(path, badSchema('n_ok', 'node', 'constructor'));
    const sheet = await loadSchema(storage, project, schema.id);

    expect(sheet.ok).toBe(false);
  });

  for (const id of RESERVED.filter((reserved) => reserved !== '__proto__')) {
    it(`project.json с id схемы "${id}": openProject и listProjects сообщают corrupt, файл не изменён`, async () => {
      const { storage, project } = await setup();
      const manifestPath = storage.join(project.dir, 'project.json');
      const doc = JSON.parse(await storage.readText(manifestPath)) as { schemas: { id: string }[] };

      doc.schemas[0]!.id = id;
      const text = JSON.stringify(doc, null, 2) + '\n';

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

  it('id самого проекта "constructor" не зарезервирован: он нигде не служит ключом, проект открывается и схемы создаются', async () => {
    const { storage, project } = await setup();
    const manifestPath = storage.join(project.dir, 'project.json');
    const doc = JSON.parse(await storage.readText(manifestPath)) as { id: string };

    doc.id = 'constructor';
    await storage.writeText(manifestPath, JSON.stringify(doc, null, 2) + '\n');
    const reopened = await openProject(storage, project.dir);

    // Резервируются id узлов, связей и схем проекта; собственный id проекта ключом нигде не служит.
    expect(reopened.ok).toBe(true);
    const next = unwrap(reopened);
    const s2 = unwrap(await createSchema({ adapter: storage, project: next }, 'S2'));

    expect(s2.schema.id.startsWith('sch_')).toBe(true);
  });
});
