// @vitest-environment node
// Атомарность на уровне продукта (docs/test-plan.md §5, п.7): отказ записи посреди операции проектов не портит
// прежние файлы, а манифест не ссылается на несуществующие файлы. Отказ вызывает ScriptedStorage
// (src/storage/testing) через failWriteAt из tests/storage/support.ts (k-я запись операции падает с кодом io). Память и диск.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/project';
import {
  createProject,
  createSchema,
  deleteSchema,
  loadSchema,
  listProjects,
  openProject,
  renameSchema,
  saveSchema,
} from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import {
  BACKENDS,
  CLOCK_1,
  CLOCK_2,
  createBackend,
  failWriteAt,
  json,
  leftoverTempDirs,
  type Backend,
} from './support';

const opened: Backend[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((b) => b.cleanup()));
});
afterAll(() => {
  expect(leftoverTempDirs()).toEqual([]);
});

interface Setup {
  b: Backend;
  faulty: ScriptedStorage;
  root: string;
  project: Project;
  schemaA: string;
  schemaB: string;
  fileA: string;
  fileB: string;
}

/** Проект с двумя схемами, в схеме A есть узел; всё записано через исправный адаптер. */
async function setup(name: 'memory' | 'disk'): Promise<Setup> {
  let faulty: ScriptedStorage | undefined;
  const b = await createBackend(name, (inner) => (faulty = new ScriptedStorage(inner)));

  opened.push(b);

  if (faulty === undefined) {
    throw new Error('wrapper was not installed');
  }

  const root = b.adapter.join(b.root, 'projects');
  let project = unwrap(await createProject(b.adapter, { root, name: 'Chat' }, CLOCK_1));
  const a = unwrap(await createSchema({ adapter: b.adapter, project }, 'Alpha', CLOCK_1));
  const withNode = {
    ...a.schema,
    nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
    layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
  };

  project = unwrap(await saveSchema({ adapter: b.adapter, project: a.project }, withNode, CLOCK_1));
  const c = unwrap(await createSchema({ adapter: b.adapter, project }, 'Beta', CLOCK_1));

  project = c.project;

  return {
    b,
    faulty,
    root,
    project,
    schemaA: a.schema.id,
    schemaB: c.schema.id,
    fileA: project.manifest.schemas[0]?.file ?? '',
    fileB: project.manifest.schemas[1]?.file ?? '',
  };
}

/** Инварианты, которые обязаны держаться после ЛЮБОГО отказа. */
async function expectConsistent(s: Setup): Promise<void> {
  const manifestText = await s.b.readRaw(s.b.adapter.join(s.project.dir, 'project.json'));
  const manifest = json(manifestText);
  const entries = manifest['schemas'] as { id: string; file: string; name: string }[];

  expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);

  for (const entry of entries) {
    const text = await s.b.readRaw(s.b.adapter.join(s.project.dir, entry.file));
    const schema = json(text);

    expect(schema['id']).toBe(entry.id);
    expect(Array.isArray(schema['nodes'])).toBe(true);
  }
}

const sizeOf = (tree: Map<string, string>): number => tree.size;

describe.each(BACKENDS)('атомарность операций проектов, $name', ({ name }) => {
  describe('createSchema', () => {
    it('отказ 1-й записи (файл схемы): ничего не изменилось, ошибка io', async () => {
      const s = await setup(name);
      const before = await s.b.tree(s.root);

      failWriteAt(s.faulty, 1);
      const result = await createSchema(
        { adapter: s.faulty, project: s.project },
        'Gamma',
        CLOCK_2,
      );

      expect(result.ok).toBe(false);
      expect(!result.ok && result.error.code).toBe('io');
      expect(!result.ok && result.error.storageCode).toBe('io');
      expect(await s.b.tree(s.root)).toEqual(before);
      await expectConsistent(s);
    });

    it('отказ 2-й записи (project.json): манифест прежний, на схему из него нет висящих ссылок', async () => {
      const s = await setup(name);
      const before = await s.b.tree(s.root);
      const manifestPath = 'chat/project.json';

      failWriteAt(s.faulty, 2);
      const result = await createSchema(
        { adapter: s.faulty, project: s.project },
        'Gamma',
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      const after = await s.b.tree(s.root);

      expect(after.get(manifestPath)).toBe(before.get(manifestPath));

      for (const [file, text] of before) {
        expect(after.get(file)).toBe(text);
      }

      // Допустим не больше одного файла-сироты, на который манифест не ссылается.
      expect(sizeOf(after) - sizeOf(before)).toBeLessThanOrEqual(1);
      await expectConsistent(s);
    });

    it('после отказа повтор проходит, и в проекте ровно одна новая схема', async () => {
      const s = await setup(name);

      failWriteAt(s.faulty, 2);
      expect(
        (await createSchema({ adapter: s.faulty, project: s.project }, 'Gamma', CLOCK_2)).ok,
      ).toBe(false);
      const again = unwrap(
        await createSchema({ adapter: s.faulty, project: s.project }, 'Gamma', CLOCK_2),
      );

      expect(again.project.manifest.schemas.map((e) => e.name)).toEqual(['Alpha', 'Beta', 'Gamma']);
      await expectConsistent(s);
    });
  });

  describe('renameSchema', () => {
    it('отказ 1-й записи: файл схемы и project.json байт в байт прежние', async () => {
      const s = await setup(name);
      const before = await s.b.tree(s.root);

      failWriteAt(s.faulty, 1);
      const result = await renameSchema(
        { adapter: s.faulty, project: s.project },
        { schemaId: s.schemaA, name: 'Renamed' },
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      expect(await s.b.tree(s.root)).toEqual(before);
    });

    it('отказ 2-й записи: project.json прежний, файл схемы читается целым, file не менялся', async () => {
      const s = await setup(name);
      const before = await s.b.tree(s.root);

      failWriteAt(s.faulty, 2);
      const result = await renameSchema(
        { adapter: s.faulty, project: s.project },
        { schemaId: s.schemaA, name: 'Renamed' },
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      const after = await s.b.tree(s.root);

      expect(after.get('chat/project.json')).toBe(before.get('chat/project.json'));
      expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
      const schema = json(after.get(`chat/${s.fileA}`) ?? '');

      expect(schema['nodes']).toEqual([{ id: 'n_ui', type: 'client', name: 'Chat UI' }]);
      await expectConsistent(s);
    });

    it('отказ 2-й записи: имя схемы в её файле и в project.json не расходятся', async () => {
      const s = await setup(name);

      failWriteAt(s.faulty, 2);
      expect(
        (
          await renameSchema(
            { adapter: s.faulty, project: s.project },
            { schemaId: s.schemaA, name: 'Renamed' },
            CLOCK_2,
          )
        ).ok,
      ).toBe(false);
      const manifest = json(await s.b.readRaw(s.b.adapter.join(s.project.dir, 'project.json')));
      const entry = (manifest['schemas'] as { id: string; name: string }[]).find(
        (e) => e.id === s.schemaA,
      );
      const file = json(await s.b.readRaw(s.b.adapter.join(s.project.dir, s.fileA)));

      expect(file['name']).toBe(entry?.name);
    });
  });

  describe('saveSchema', () => {
    const edited = (s: Setup, renamed: boolean) => ({
      formatVersion: 1 as const,
      id: s.schemaA,
      kind: 'architecture',
      name: renamed ? 'Alpha v2' : 'Alpha',
      nodes: [
        { id: 'n_ui', type: 'client', name: 'Chat UI' },
        { id: 'n_srv', type: 'service', name: 'Chat Server' },
      ],
      edges: [],
      layout: { nodes: { n_ui: { x: 1, y: 2 }, n_srv: { x: 3, y: 4 } }, edges: {} },
    });

    it('отказ записи файла схемы: прежний файл схемы и project.json байт в байт', async () => {
      const s = await setup(name);
      const before = await s.b.tree(s.root);

      failWriteAt(s.faulty, 1);
      const result = await saveSchema(
        { adapter: s.faulty, project: s.project },
        edited(s, true),
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      expect(await s.b.tree(s.root)).toEqual(before);
      expect(unwrap(await loadSchema(s.b.adapter, s.project, s.schemaA)).nodes).toHaveLength(1);
    });

    it('отказ записи project.json: манифест прежний, файл схемы либо прежний, либо новый целиком', async () => {
      const s = await setup(name);
      const before = await s.b.tree(s.root);

      failWriteAt(s.faulty, 2);
      const result = await saveSchema(
        { adapter: s.faulty, project: s.project },
        edited(s, false),
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      const after = await s.b.tree(s.root);

      expect(after.get('chat/project.json')).toBe(before.get('chat/project.json'));
      const nodes = json(after.get(`chat/${s.fileA}`) ?? '')['nodes'] as unknown[];

      expect([1, 2]).toContain(nodes.length);
      await expectConsistent(s);
    });

    it('отказ записи project.json при смене имени: данные схемы сохранены, манифест прежний, следующее сохранение выравнивает имя', async () => {
      const s = await setup(name);
      const manifestBefore = await s.b.readRaw(s.b.adapter.join(s.project.dir, 'project.json'));

      failWriteAt(s.faulty, 2);
      const result = await saveSchema(
        { adapter: s.faulty, project: s.project },
        edited(s, true),
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');

      const file = json(await s.b.readRaw(s.b.adapter.join(s.project.dir, s.fileA)));

      expect(file['name']).toBe('Alpha v2');
      expect((file['nodes'] as { id: string }[]).map((n) => n.id)).toEqual(['n_ui', 'n_srv']);
      expect(file['layout']).toEqual({
        nodes: { n_ui: { x: 1, y: 2 }, n_srv: { x: 3, y: 4 } },
        edges: {},
      });

      const manifestText = await s.b.readRaw(s.b.adapter.join(s.project.dir, 'project.json'));

      expect(manifestText).toBe(manifestBefore);
      const manifest = json(manifestText);
      const entry = (manifest['schemas'] as { id: string; name: string }[]).find(
        (e) => e.id === s.schemaA,
      );

      expect(entry?.name).toBe('Alpha');
      expect(manifest['updatedAt']).toBe(s.project.manifest.updatedAt);
      await expectConsistent(s);

      const reopened = unwrap(await openProject(s.b.adapter, s.project.dir));

      expect(unwrap(await loadSchema(s.b.adapter, reopened, s.schemaA)).name).toBe('Alpha v2');

      const healed = unwrap(
        await saveSchema({ adapter: s.b.adapter, project: reopened }, edited(s, true), CLOCK_2),
      );

      expect(healed.manifest.schemas.find((e) => e.id === s.schemaA)?.name).toBe('Alpha v2');
      const after = json(await s.b.readRaw(s.b.adapter.join(s.project.dir, 'project.json')));

      expect(
        (after['schemas'] as { id: string; name: string }[]).find((e) => e.id === s.schemaA)?.name,
      ).toBe('Alpha v2');
    });
  });

  describe('deleteSchema', () => {
    it('отказ записи project.json: запись и файл схемы остались, всё прежнее', async () => {
      const s = await setup(name);
      const before = await s.b.tree(s.root);

      failWriteAt(s.faulty, 1);
      const result = await deleteSchema(
        { adapter: s.faulty, project: s.project },
        s.schemaA,
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      expect(await s.b.tree(s.root)).toEqual(before);
    });

    it('отказ удаления файла после записи манифеста: записи в манифесте нет, остальное цело', async () => {
      const s = await setup(name);

      s.faulty.failOn('remove', { times: Infinity });
      const result = await deleteSchema(
        { adapter: s.faulty, project: s.project },
        s.schemaA,
        CLOCK_2,
      );
      const after = await s.b.tree(s.root);
      const manifest = json(after.get('chat/project.json') ?? '');

      expect((manifest['schemas'] as { id: string }[]).map((e) => e.id)).toEqual([s.schemaB]);
      expect(after.has(`chat/${s.fileB}`)).toBe(true);
      expect(result.ok).toBe(true);
      await expectConsistent(s);
    });
  });

  describe('createProject', () => {
    it('отказ записи project.json: проекта в списке нет, ошибки не видно, повтор создаёт проект', async () => {
      const s = await setup(name);
      const root2 = s.b.adapter.join(s.b.root, 'second-root');

      failWriteAt(s.faulty, 1);
      const failed = await createProject(s.faulty, { root: root2, name: 'Fresh' }, CLOCK_2);

      expect(!failed.ok && failed.error.code).toBe('io');
      const listing = unwrap(await listProjects(s.b.adapter, root2));

      expect(listing).toEqual([]);

      const retry = unwrap(await createProject(s.faulty, { root: root2, name: 'Fresh' }, CLOCK_2));
      const after = unwrap(await listProjects(s.b.adapter, root2));

      expect(after).toHaveLength(1);
      expect(after[0]).toEqual({ dir: retry.dir, manifest: retry.manifest });
      expect(retry.manifest.name).toBe('Fresh');
    });
  });
});
