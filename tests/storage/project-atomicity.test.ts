// @vitest-environment node
// A failed write in the middle of a project operation does not spoil the old files, and the manifest never points
// at a missing file. The k-th write fails with `io`, on memory and on disk.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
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
  await Promise.all(opened.splice(0).map((backend) => backend.cleanup()));
});

afterAll(() => {
  expect(leftoverTempDirs()).toEqual([]);
});

interface Setup {
  backend: Backend;
  faulty: ScriptedStorage;
  root: string;
  project: Project;
  schemaA: string;
  schemaB: string;
  fileA: string;
  fileB: string;
}

/** A project with two schemas, schema A has a node; all written through a healthy adapter. */
async function setup(name: 'memory' | 'disk'): Promise<Setup> {
  let faulty: ScriptedStorage | undefined;
  const backend = await createBackend(name, (inner) => {
    faulty = new ScriptedStorage(inner);

    return faulty;
  });

  opened.push(backend);

  if (faulty === undefined) {
    throw new Error('wrapper was not installed');
  }

  const root = backend.adapter.join(backend.root, 'projects');
  let project = unwrap(await createProject(backend.adapter, { root, name: 'Chat' }, CLOCK_1));
  const created = unwrap(
    await createSchema({ adapter: backend.adapter, project }, 'Alpha', CLOCK_1),
  );
  const withNode = {
    ...created.schema,
    nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
    layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
  };

  project = unwrap(
    await saveSchema({ adapter: backend.adapter, project: created.project }, withNode, CLOCK_1),
  );
  const betaCreated = unwrap(
    await createSchema({ adapter: backend.adapter, project }, 'Beta', CLOCK_1),
  );

  project = betaCreated.project;

  return {
    backend,
    faulty,
    root,
    project,
    schemaA: created.schema.id,
    schemaB: betaCreated.schema.id,
    fileA: project.manifest.schemas[0]?.file ?? '',
    fileB: project.manifest.schemas[1]?.file ?? '',
  };
}

/** Invariants that must hold after any failure. */
async function expectConsistent(stage: Setup): Promise<void> {
  const manifestText = await stage.backend.readRaw(
    stage.backend.adapter.join(stage.project.dir, 'project.json'),
  );
  const manifest = json(manifestText);
  const entries = manifest['schemas'] as { id: string; file: string; name: string }[];

  expect(new Set(entries.map((listedEntry) => listedEntry.id)).size).toBe(entries.length);

  for (const entry of entries) {
    const text = await stage.backend.readRaw(
      stage.backend.adapter.join(stage.project.dir, entry.file),
    );
    const schema = json(text);

    expect(schema['id']).toBe(entry.id);
    expect(Array.isArray(schema['nodes'])).toBe(true);
  }
}

function sizeOf(tree: Map<string, string>): number {
  return tree.size;
}

async function expectRenamedSchemaFile(stage: Setup) {
  const file = json(
    await stage.backend.readRaw(stage.backend.adapter.join(stage.project.dir, stage.fileA)),
  );

  expect(file['name']).toBe('Alpha v2');
  expect((file['nodes'] as { id: string }[]).map((node) => node.id)).toEqual(['n_ui', 'n_srv']);
  expect(file['layout']).toEqual({
    nodes: { n_ui: { x: 1, y: 2 }, n_srv: { x: 3, y: 4 } },
    edges: {},
  });
}

async function expectNameHealed(stage: Setup, schema: Parameters<typeof saveSchema>[1]) {
  const reopened = unwrap(await openProject(stage.backend.adapter, stage.project.dir));

  expect(unwrap(await loadSchema(stage.backend.adapter, reopened, stage.schemaA)).name).toBe(
    'Alpha v2',
  );

  const healed = unwrap(
    await saveSchema({ adapter: stage.backend.adapter, project: reopened }, schema, CLOCK_2),
  );

  expect(
    healed.manifest.schemas.find((listedEntry) => listedEntry.id === stage.schemaA)?.name,
  ).toBe('Alpha v2');
  const after = json(
    await stage.backend.readRaw(stage.backend.adapter.join(stage.project.dir, 'project.json')),
  );

  expect(
    (after['schemas'] as { id: string; name: string }[]).find(
      (listedEntry) => listedEntry.id === stage.schemaA,
    )?.name,
  ).toBe('Alpha v2');
}

describe.each(BACKENDS)('атомарность операций проектов, $name', ({ name }) => {
  describe('createSchema', () => {
    it('отказ 1-й записи (файл схемы): ничего не изменилось, ошибка io', async () => {
      const stage = await setup(name);
      const before = await stage.backend.tree(stage.root);

      failWriteAt(stage.faulty, 1);
      const result = await createSchema(
        { adapter: stage.faulty, project: stage.project },
        'Gamma',
        CLOCK_2,
      );

      expect(result.ok).toBe(false);
      expect(!result.ok && result.error.code).toBe('io');
      expect(!result.ok && result.error.storageCode).toBe('io');
      expect(await stage.backend.tree(stage.root)).toEqual(before);
      await expectConsistent(stage);
    });

    it('отказ 2-й записи (project.json): манифест прежний, на схему из него нет висящих ссылок', async () => {
      const stage = await setup(name);
      const before = await stage.backend.tree(stage.root);
      const manifestPath = 'chat/project.json';

      failWriteAt(stage.faulty, 2);
      const result = await createSchema(
        { adapter: stage.faulty, project: stage.project },
        'Gamma',
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      const after = await stage.backend.tree(stage.root);

      expect(after.get(manifestPath)).toBe(before.get(manifestPath));

      for (const [file, text] of before) {
        expect(after.get(file)).toBe(text);
      }

      // At most one orphan file that the manifest does not point at is allowed.
      expect(sizeOf(after) - sizeOf(before)).toBeLessThanOrEqual(1);
      await expectConsistent(stage);
    });

    it('после отказа повтор проходит, и в проекте ровно одна новая схема', async () => {
      const stage = await setup(name);

      failWriteAt(stage.faulty, 2);
      expect(
        (await createSchema({ adapter: stage.faulty, project: stage.project }, 'Gamma', CLOCK_2))
          .ok,
      ).toBe(false);
      const again = unwrap(
        await createSchema({ adapter: stage.faulty, project: stage.project }, 'Gamma', CLOCK_2),
      );

      expect(again.project.manifest.schemas.map((listedEntry) => listedEntry.name)).toEqual([
        'Alpha',
        'Beta',
        'Gamma',
      ]);
      await expectConsistent(stage);
    });
  });

  describe('renameSchema', () => {
    it('отказ 1-й записи: файл схемы и project.json байт в байт прежние', async () => {
      const stage = await setup(name);
      const before = await stage.backend.tree(stage.root);

      failWriteAt(stage.faulty, 1);
      const result = await renameSchema(
        { adapter: stage.faulty, project: stage.project },
        { schemaId: stage.schemaA, name: 'Renamed' },
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      expect(await stage.backend.tree(stage.root)).toEqual(before);
    });

    it('отказ 2-й записи: project.json прежний, файл схемы читается целым, file не менялся', async () => {
      const stage = await setup(name);
      const before = await stage.backend.tree(stage.root);

      failWriteAt(stage.faulty, 2);
      const result = await renameSchema(
        { adapter: stage.faulty, project: stage.project },
        { schemaId: stage.schemaA, name: 'Renamed' },
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      const after = await stage.backend.tree(stage.root);

      expect(after.get('chat/project.json')).toBe(before.get('chat/project.json'));
      expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
      const schema = json(after.get(`chat/${stage.fileA}`) ?? '');

      expect(schema['nodes']).toEqual([{ id: 'n_ui', type: 'client', name: 'Chat UI' }]);
      await expectConsistent(stage);
    });

    it('отказ 2-й записи: имя схемы в её файле и в project.json не расходятся', async () => {
      const stage = await setup(name);

      failWriteAt(stage.faulty, 2);
      expect(
        (
          await renameSchema(
            { adapter: stage.faulty, project: stage.project },
            { schemaId: stage.schemaA, name: 'Renamed' },
            CLOCK_2,
          )
        ).ok,
      ).toBe(false);
      const manifest = json(
        await stage.backend.readRaw(stage.backend.adapter.join(stage.project.dir, 'project.json')),
      );
      const entry = (manifest['schemas'] as { id: string; name: string }[]).find(
        (listedEntry) => listedEntry.id === stage.schemaA,
      );
      const file = json(
        await stage.backend.readRaw(stage.backend.adapter.join(stage.project.dir, stage.fileA)),
      );

      expect(file['name']).toBe(entry?.name);
    });
  });

  describe('saveSchema', () => {
    const edited = (stage: Setup, { isRenamed }: { isRenamed: boolean }) => ({
      formatVersion: 1 as const,
      id: stage.schemaA,
      kind: 'architecture',
      name: isRenamed ? 'Alpha v2' : 'Alpha',
      nodes: [
        { id: 'n_ui', type: 'client', name: 'Chat UI' },
        { id: 'n_srv', type: 'service', name: 'Chat Server' },
      ],
      edges: [],
      layout: { nodes: { n_ui: { x: 1, y: 2 }, n_srv: { x: 3, y: 4 } }, edges: {} },
    });

    it('отказ записи файла схемы: прежний файл схемы и project.json байт в байт', async () => {
      const stage = await setup(name);
      const before = await stage.backend.tree(stage.root);

      failWriteAt(stage.faulty, 1);
      const result = await saveSchema(
        { adapter: stage.faulty, project: stage.project },
        edited(stage, { isRenamed: true }),
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      expect(await stage.backend.tree(stage.root)).toEqual(before);
      expect(
        unwrap(await loadSchema(stage.backend.adapter, stage.project, stage.schemaA)).nodes,
      ).toHaveLength(1);
    });

    it('отказ записи project.json: манифест прежний, файл схемы либо прежний, либо новый целиком', async () => {
      const stage = await setup(name);
      const before = await stage.backend.tree(stage.root);

      failWriteAt(stage.faulty, 2);
      const result = await saveSchema(
        { adapter: stage.faulty, project: stage.project },
        edited(stage, { isRenamed: false }),
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      const after = await stage.backend.tree(stage.root);

      expect(after.get('chat/project.json')).toBe(before.get('chat/project.json'));
      const nodes = json(after.get(`chat/${stage.fileA}`) ?? '')['nodes'] as unknown[];

      expect([1, 2]).toContain(nodes.length);
      await expectConsistent(stage);
    });

    it('отказ записи project.json при смене имени: данные схемы сохранены, манифест прежний, следующее сохранение выравнивает имя', async () => {
      const stage = await setup(name);
      const manifestBefore = await stage.backend.readRaw(
        stage.backend.adapter.join(stage.project.dir, 'project.json'),
      );

      failWriteAt(stage.faulty, 2);
      const result = await saveSchema(
        { adapter: stage.faulty, project: stage.project },
        edited(stage, { isRenamed: true }),
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');

      await expectRenamedSchemaFile(stage);

      const manifestText = await stage.backend.readRaw(
        stage.backend.adapter.join(stage.project.dir, 'project.json'),
      );

      expect(manifestText).toBe(manifestBefore);
      const manifest = json(manifestText);
      const entry = (manifest['schemas'] as { id: string; name: string }[]).find(
        (listedEntry) => listedEntry.id === stage.schemaA,
      );

      expect(entry?.name).toBe('Alpha');
      expect(manifest['updatedAt']).toBe(stage.project.manifest.updatedAt);
      await expectConsistent(stage);

      await expectNameHealed(stage, edited(stage, { isRenamed: true }));
    });
  });

  describe('deleteSchema', () => {
    it('отказ записи project.json: запись и файл схемы остались, всё прежнее', async () => {
      const stage = await setup(name);
      const before = await stage.backend.tree(stage.root);

      failWriteAt(stage.faulty, 1);
      const result = await deleteSchema(
        { adapter: stage.faulty, project: stage.project },
        stage.schemaA,
        CLOCK_2,
      );

      expect(!result.ok && result.error.code).toBe('io');
      expect(await stage.backend.tree(stage.root)).toEqual(before);
    });

    it('отказ удаления файла после записи манифеста: записи в манифесте нет, остальное цело', async () => {
      const stage = await setup(name);

      stage.faulty.failOn('remove', { times: Infinity });
      const result = await deleteSchema(
        { adapter: stage.faulty, project: stage.project },
        stage.schemaA,
        CLOCK_2,
      );
      const after = await stage.backend.tree(stage.root);
      const manifest = json(after.get('chat/project.json') ?? '');

      expect(
        (manifest['schemas'] as { id: string }[]).map((listedEntry) => listedEntry.id),
      ).toEqual([stage.schemaB]);
      expect(after.has(`chat/${stage.fileB}`)).toBe(true);
      expect(result.ok).toBe(true);
      await expectConsistent(stage);
    });
  });

  describe('createProject', () => {
    it('отказ записи project.json: проекта в списке нет, ошибки не видно, повтор создаёт проект', async () => {
      const stage = await setup(name);
      const root2 = stage.backend.adapter.join(stage.backend.root, 'second-root');

      failWriteAt(stage.faulty, 1);
      const failed = await createProject(stage.faulty, { root: root2, name: 'Fresh' }, CLOCK_2);

      expect(!failed.ok && failed.error.code).toBe('io');
      const listing = unwrap(await listProjects(stage.backend.adapter, root2));

      expect(listing).toEqual([]);

      const retry = unwrap(
        await createProject(stage.faulty, { root: root2, name: 'Fresh' }, CLOCK_2),
      );
      const after = unwrap(await listProjects(stage.backend.adapter, root2));

      expect(after).toHaveLength(1);
      expect(after[0]).toEqual({ dir: retry.dir, manifest: retry.manifest });
      expect(retry.manifest.name).toBe('Fresh');
    });
  });
});
