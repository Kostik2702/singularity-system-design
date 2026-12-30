import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { emptySchema } from '@/model';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import { ScriptedStorage, createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { FIRST_DAY, SECOND_DAY, THIRD_DAY, FOURTH_DAY, clockAt } from '@/storage/testing/clock';
import { WHEN, type Moment } from '@/storage/testing/write-moments';
import { isManifestPath } from '@/storage/testing/paths';
import {
  createProject,
  createSchema,
  deleteSchema,
  listProjects,
  loadSchema,
  openProject,
  renameSchema,
  saveSchema,
} from './index';

const ROOT = '/projects';

function deepFreeze<Value>(value: Value): Value {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }

  return value;
}

async function setup<Adapter extends StorageAdapter>(
  storage: Adapter,
): Promise<{ storage: Adapter; project: Project }> {
  const project = unwrap(
    await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
  );

  return { storage, project };
}

async function names(storage: StorageAdapter, dir: string): Promise<string[]> {
  return (await storage.list(dir)).map((entry) => entry.name);
}

function isSchemaFile(path: string): boolean {
  return path.includes('/schemas/');
}

const UNREADABLE_MANIFEST = {
  ok: false,
  error: {
    code: 'manifest_unreadable',
    reason: 'corrupt',
    path: '/projects/chat-app/project.json',
  },
};

describe('createProject', () => {
  it('creates the root, the project folder, schemas/ and project.json', async () => {
    const storage = new MemoryStorage();
    const result = unwrap(
      await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
    );

    expect(result.dir).toBe('/projects/chat-app');
    expect(result.manifest).toEqual({
      formatVersion: 1,
      id: expect.stringMatching(/^prj_[a-z0-9]{8}$/),
      name: 'Chat App',
      createdAt: FIRST_DAY,
      updatedAt: FIRST_DAY,
      schemas: [],
    });
    expect(await names(storage, ROOT)).toEqual(['chat-app']);
    expect(await names(storage, '/projects/chat-app')).toEqual(['project.json', 'schemas']);
    expect(unwrap(await openProject(storage, result.dir))).toEqual(result);
  });

  it('stores the trimmed name', async () => {
    const project = unwrap(
      await createProject(
        new MemoryStorage(),
        { root: ROOT, name: '  Chat App \n' },
        clockAt(FIRST_DAY),
      ),
    );

    expect(project.manifest.name).toBe('Chat App');
  });

  it('a Cyrillic name gives a Latin folder', async () => {
    const storage = new MemoryStorage();
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'Чат-приложение' }, clockAt(FIRST_DAY)),
    );

    expect(project.dir).toBe('/projects/chat-prilozhenie');
    expect(project.manifest.name).toBe('Чат-приложение');
  });

  it('a name without usable characters gives the folder "project"', async () => {
    const project = unwrap(
      await createProject(new MemoryStorage(), { root: ROOT, name: '日本語' }, clockAt(FIRST_DAY)),
    );

    expect(project.dir).toBe('/projects/project');
  });

  it('two projects with one name get different folders and different ids', async () => {
    const storage = new MemoryStorage();
    const first = unwrap(
      await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
    );
    const second = unwrap(
      await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
    );
    const third = unwrap(
      await createProject(storage, { root: ROOT, name: 'chat app' }, clockAt(FIRST_DAY)),
    );

    expect([first.dir, second.dir, third.dir]).toEqual([
      '/projects/chat-app',
      '/projects/chat-app-2',
      '/projects/chat-app-3',
    ]);
    expect(new Set([first.manifest.id, second.manifest.id, third.manifest.id]).size).toBe(3);
  });

  it('a stranger folder with the same name in another case counts as taken', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/Chat-App');
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
    );

    expect(project.dir).toBe('/projects/chat-app-2');
  });

  it('a stranger file with the same name counts as taken', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir(ROOT);
    await storage.writeText('/projects/chat-app', 'not a folder');
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
    );

    expect(project.dir).toBe('/projects/chat-app-2');
    expect(await storage.readText('/projects/chat-app')).toBe('not a folder');
  });

  it.each([[''], ['   '], ['\t\n']])('refuses the name %j and writes nothing', async (name) => {
    const storage = new MemoryStorage();
    const result = await createProject(storage, { root: ROOT, name });

    expect(result).toEqual({ ok: false, error: { code: 'invalid_name', path: ROOT } });
    expect(await storage.exists(ROOT)).toBe(false);
  });

  it('reports io when the root is a file', async () => {
    const storage = new MemoryStorage();

    await storage.writeText(ROOT, 'file');
    const result = await createProject(storage, { root: ROOT, name: 'Chat App' });

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: ROOT, storageCode: 'already_exists' },
    });
  });

  it('a failure while writing project.json leaves a folder that listProjects ignores', async () => {
    const storage = createScriptedStorage();

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });
    const result = await createProject(storage, { root: ROOT, name: 'Chat App' });

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: '/projects/chat-app/project.json', storageCode: 'io' },
    });
    storage.clearFailures();
    expect(unwrap(await listProjects(storage, ROOT))).toEqual([]);
  });

  describe('a failed write of a new project', () => {
    const FAILED = {
      ok: false,
      error: { code: 'io', path: '/projects/chat-app/project.json', storageCode: 'io' },
    };

    it('leaves no folder behind, and a retry with the same name gets the same folder', async () => {
      const storage = createScriptedStorage();

      storage.failOn('writeText', { match: isManifestPath, times: Infinity });
      expect(
        await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
      ).toEqual(FAILED);
      expect(await names(storage, ROOT)).toEqual([]);

      storage.clearFailures();
      const retry = unwrap(
        await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
      );

      expect(retry.dir).toBe('/projects/chat-app');
      expect(await names(storage, ROOT)).toEqual(['chat-app']);
    });

    it('keeps the other projects of the root', async () => {
      const storage = createScriptedStorage();
      const first = unwrap(
        await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
      );

      storage.failOn('writeText', { match: isManifestPath, times: Infinity });
      const failed = await createProject(
        storage,
        { root: ROOT, name: 'Chat App' },
        clockAt(FIRST_DAY),
      );

      expect(failed).toEqual({
        ok: false,
        error: { code: 'io', path: '/projects/chat-app-2/project.json', storageCode: 'io' },
      });
      expect(await names(storage, ROOT)).toEqual(['chat-app']);
      storage.clearFailures();
      expect(unwrap(await openProject(storage, first.dir))).toEqual(first);
    });

    it('returns the write error, not the error of the cleanup, when the folder cannot be removed', async () => {
      const storage = createScriptedStorage();

      storage.failOn('writeText', { match: isManifestPath, times: Infinity });
      storage.failOn('removeEmptyDir', { match: () => true, times: Infinity });
      expect(
        await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
      ).toEqual(FAILED);
      expect(await names(storage, '/projects/chat-app')).toEqual(['schemas']);
    });

    it.each(['notes.txt', 'project.json'])(
      'does not remove a folder in which another process put %s',
      async (stranger) => {
        const storage = createScriptedStorage();
        const parked = storage.hold('mkdir', '/projects/chat-app/schemas');

        storage.failOn('writeText', { match: isManifestPath, times: Infinity });
        const creating = createProject(
          storage,
          { root: ROOT, name: 'Chat App' },
          clockAt(FIRST_DAY),
        );

        await parked.reached;
        await storage.inner.mkdir('/projects/chat-app');
        await storage.inner.writeText(`/projects/chat-app/${stranger}`, 'theirs');
        parked.release();
        // A project.json of the other process is not written over: the refusal replaces the scripted failure
        const created = await creating;

        expect(created).toEqual(stranger === 'project.json' ? UNREADABLE_MANIFEST : FAILED);
        expect(await storage.readText(`/projects/chat-app/${stranger}`)).toBe('theirs');
      },
    );

    it('does not remove a folder in which our own schemas/ holds something', async () => {
      const storage = createScriptedStorage();
      const parked = storage.hold('mkdir', '/projects/chat-app/schemas');

      storage.failOn('writeText', { match: isManifestPath, times: Infinity });
      const creating = createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY));

      await parked.reached;
      await storage.inner.mkdir('/projects/chat-app/schemas');
      await storage.inner.writeText('/projects/chat-app/schemas/a.json', 'theirs');
      parked.release();
      expect(await creating).toEqual(FAILED);
      expect(await storage.readText('/projects/chat-app/schemas/a.json')).toBe('theirs');
    });
  });
});

describe('openProject', () => {
  it('reports not_found for a missing folder', async () => {
    const result = await openProject(new MemoryStorage(), '/projects/none');

    expect(result).toEqual({
      ok: false,
      error: { code: 'not_found', path: '/projects/none/project.json' },
    });
  });

  it('reports corrupt with the format errors for broken JSON', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p');
    await storage.writeText('/projects/p/project.json', '{ "formatVersion": ');
    const result = await openProject(storage, '/projects/p');

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'corrupt',
        path: '/projects/p/project.json',
        formatErrors: [{ code: 'invalid_json' }],
      },
    });
  });

  it('reports corrupt for a file that is JSON but not a project', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p');
    await storage.writeText('/projects/p/project.json', '{ "formatVersion": 1, "name": 5 }');
    const result = await openProject(storage, '/projects/p');

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'corrupt',
        formatErrors: expect.arrayContaining([
          expect.objectContaining({ code: 'invalid_shape', path: 'name' }),
        ]),
      },
    });
  });

  it('reports newer_version for a file from a newer build', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p');
    await storage.writeText('/projects/p/project.json', '{ "formatVersion": 2 }');
    const result = await openProject(storage, '/projects/p');

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'newer_version', formatErrors: [{ code: 'newer_version' }] },
    });
  });

  it('reports io when project.json is a folder', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p/project.json');
    const result = await openProject(storage, '/projects/p');

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: '/projects/p/project.json', storageCode: 'io' },
    });
  });
});

describe('listProjects', () => {
  it('returns [] for an empty root', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir(ROOT);
    expect(unwrap(await listProjects(storage, ROOT))).toEqual([]);
  });

  it('lists projects newest first by updatedAt; broken entries go last by folder name; strangers are skipped', async () => {
    const storage = new MemoryStorage();
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'a' }, clockAt(SECOND_DAY)),
    );
    const otherProject = unwrap(
      await createProject(storage, { root: ROOT, name: 'c' }, clockAt(FOURTH_DAY)),
    );
    const nextProject = unwrap(
      await createProject(storage, { root: ROOT, name: 'd' }, clockAt(THIRD_DAY)),
    );

    await storage.mkdir('/projects/b');
    await storage.writeText('/projects/b/project.json', 'not json at all');
    await storage.mkdir('/projects/0-newer');
    await storage.writeText('/projects/0-newer/project.json', '{ "formatVersion": 2 }');
    await storage.writeText('/projects/notes.txt', 'a stranger file');
    await storage.writeText('/projects/project.json', '{}');
    await storage.mkdir('/projects/empty-folder');
    await storage.mkdir('/projects/folder-with-stuff');
    await storage.writeText('/projects/folder-with-stuff/readme.md', 'hi');

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing).toEqual([
      { dir: '/projects/c', manifest: otherProject.manifest },
      { dir: '/projects/d', manifest: nextProject.manifest },
      { dir: '/projects/a', manifest: project.manifest },
      {
        dir: '/projects/0-newer',
        error: expect.objectContaining({ code: 'newer_version' }),
      },
      {
        dir: '/projects/b',
        error: {
          code: 'corrupt',
          path: '/projects/b/project.json',
          formatErrors: [{ code: 'invalid_json', line: 1, message: expect.any(String) }],
        },
      },
    ]);
  });

  it('puts projects with the same updatedAt in folder-name order', async () => {
    const storage = new MemoryStorage();

    for (const name of ['c', 'a', 'b']) {
      await createProject(storage, { root: ROOT, name }, clockAt(SECOND_DAY));
    }

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => entry.dir)).toEqual([
      '/projects/a',
      '/projects/b',
      '/projects/c',
    ]);
  });

  it('puts a project saved later above one created earlier, whatever the folder names', async () => {
    const storage = new MemoryStorage();
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'a' }, clockAt(FIRST_DAY)),
    );

    unwrap(await createProject(storage, { root: ROOT, name: 'b' }, clockAt(SECOND_DAY)));
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const edited = { ...created.schema, nodes: [] } as SchemaFile;

    unwrap(
      await saveSchema({ adapter: storage, project: created.project }, edited, clockAt(THIRD_DAY)),
    );

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => entry.dir)).toEqual(['/projects/a', '/projects/b']);
    expect((listing[0] as Project).manifest.updatedAt).toBe(THIRD_DAY);
  });

  it('lists the project with an unparsable updatedAt after the dated ones, before the broken ones', async () => {
    const storage = new MemoryStorage();

    unwrap(await createProject(storage, { root: ROOT, name: 'dated' }, clockAt(FIRST_DAY)));
    const odd = unwrap(
      await createProject(storage, { root: ROOT, name: 'odd' }, clockAt(FIRST_DAY)),
    );

    await storage.writeText(
      '/projects/odd/project.json',
      JSON.stringify({ ...odd.manifest, updatedAt: 'yesterday-ish' }),
    );
    await storage.mkdir('/projects/aaa-broken');
    await storage.writeText('/projects/aaa-broken/project.json', 'nope');

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => entry.dir)).toEqual([
      '/projects/dated',
      '/projects/odd',
      '/projects/aaa-broken',
    ]);
  });

  it('reports an unreadable manifest as an entry, not as a failure of the whole list', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/projects/p/project.json');
    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing).toEqual([
      {
        dir: '/projects/p',
        error: { code: 'io', path: '/projects/p/project.json', storageCode: 'io' },
      },
    ]);
  });

  it('returns [] when the root does not exist (first run)', async () => {
    expect(await listProjects(new MemoryStorage(), ROOT)).toEqual({ ok: true, value: [] });
  });

  it('fails with io when listing the root is refused', async () => {
    const storage = createScriptedStorage();

    storage.failOn('list', { times: Infinity });
    expect(await listProjects(storage, ROOT)).toEqual({
      ok: false,
      error: { code: 'io', path: ROOT, storageCode: 'io' },
    });
  });

  it('does not throw when exists fails for one project: that entry has an error, the rest are listed', async () => {
    const storage = createScriptedStorage();

    storage.failOn('exists', {
      match: (path) => path === '/projects/b/project.json',
      times: Infinity,
    });
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'a' }, clockAt(FIRST_DAY)),
    );

    unwrap(await createProject(storage, { root: ROOT, name: 'b' }, clockAt(FIRST_DAY)));
    const otherProject = unwrap(
      await createProject(storage, { root: ROOT, name: 'c' }, clockAt(SECOND_DAY)),
    );

    const result = await listProjects(storage, ROOT);

    expect(unwrap(result)).toEqual([
      { dir: '/projects/c', manifest: otherProject.manifest },
      { dir: '/projects/a', manifest: project.manifest },
      {
        dir: '/projects/b',
        error: { code: 'io', path: '/projects/b/project.json', storageCode: 'io' },
      },
    ]);
  });

  it('fails with io when the root is a file', async () => {
    const storage = new MemoryStorage();

    await storage.writeText(ROOT, 'file');
    const result = await listProjects(storage, ROOT);

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: ROOT, storageCode: 'not_a_directory' },
    });
  });
});

describe('reserved Windows names', () => {
  it('a project named Con gets the folder con-2; console stays console', async () => {
    const storage = new MemoryStorage();

    expect(
      unwrap(await createProject(storage, { root: ROOT, name: 'Con' }, clockAt(FIRST_DAY))).dir,
    ).toBe('/projects/con-2');
    expect(
      unwrap(await createProject(storage, { root: ROOT, name: 'console' }, clockAt(FIRST_DAY))).dir,
    ).toBe('/projects/console');
  });

  it('a schema named NUL gets the file nul-2.json; console stays console.json', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const nul = unwrap(
      await createSchema({ adapter: storage, project }, 'NUL', clockAt(SECOND_DAY)),
    );
    const openedConsole = unwrap(
      await createSchema(
        { adapter: storage, project: nul.project },
        'console',
        clockAt(SECOND_DAY),
      ),
    );

    expect(openedConsole.project.manifest.schemas.map((entry) => entry.file)).toEqual([
      'schemas/nul-2.json',
      'schemas/console.json',
    ]);
    expect(nul.project.manifest.schemas[0]?.name).toBe('NUL');
  });
});

interface ListedSchema {
  slug: string;
  name: string;
  at: string;
}

function listedEntry(id: string, { slug, name, at }: ListedSchema) {
  return { id, file: `schemas/${slug}.json`, name, updatedAt: at };
}

function listedInOrder(firstId: string, secondId: string) {
  return [
    listedEntry(firstId, { slug: 'system-overview', name: 'System Overview', at: SECOND_DAY }),
    listedEntry(secondId, { slug: 'message-exchange', name: 'Message exchange', at: THIRD_DAY }),
  ];
}

describe('createSchema', () => {
  it('adds schemas in creation order, with files named after the titles', async () => {
    const time = clockAt(SECOND_DAY);
    const later = clockAt(THIRD_DAY);
    const { storage, project } = await setup(new MemoryStorage());

    deepFreeze(project);

    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'System Overview', time),
    );
    const second = unwrap(
      await createSchema({ adapter: storage, project: first.project }, 'Message exchange', later),
    );

    expect(project.manifest.schemas).toEqual([]);
    expect(second.project.dir).toBe('/projects/chat-app');
    const listed = listedInOrder(first.schema.id, second.schema.id);

    expect(second.project.manifest).toEqual({
      ...project.manifest,
      updatedAt: THIRD_DAY,
      schemas: listed,
    });
    expect(first.schema.id).toMatch(/^sch_[a-z0-9]{8}$/);
    expect(second.schema.id).not.toBe(first.schema.id);
    expect(first.schema).toEqual({
      formatVersion: 1,
      id: first.schema.id,
      kind: 'architecture',
      name: 'System Overview',
      nodes: [],
      edges: [],
      layout: { nodes: {}, edges: {} },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'message-exchange.json',
      'system-overview.json',
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(second.project);
    expect(unwrap(await loadSchema(storage, second.project, first.schema.id))).toEqual(
      first.schema,
    );
  });

  it('a Cyrillic title gives a Latin file name', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Обзор системы', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]).toMatchObject({
      file: 'schemas/obzor-sistemy.json',
      name: 'Обзор системы',
    });
  });

  it('a title without usable characters gives the file "schema.json"', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, '???', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]?.file).toBe('schemas/schema.json');
  });

  it('two schemas with one title get different files', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema(
        { adapter: storage, project: first.project },
        'Overview',
        clockAt(SECOND_DAY),
      ),
    );

    expect(second.project.manifest.schemas.map((entry) => entry.file)).toEqual([
      'schemas/overview.json',
      'schemas/overview-2.json',
    ]);
  });

  it('a stranger file in schemas/ counts as taken, whatever its case', async () => {
    const { storage, project } = await setup(new MemoryStorage());

    await storage.writeText('/projects/chat-app/schemas/Overview.JSON', 'stranger');
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]?.file).toBe('schemas/overview-2.json');
    expect(await storage.readText('/projects/chat-app/schemas/Overview.JSON')).toBe('stranger');
  });

  it('a file named by the manifest counts as taken even when it is missing on disk', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const ghost: Project = {
      dir: project.dir,
      manifest: {
        ...project.manifest,
        schemas: [{ id: 'sch_ghost', file: 'schemas/Ghost.json', name: 'Ghost' }],
      },
    };
    const created = unwrap(
      await createSchema({ adapter: storage, project: ghost }, 'Ghost', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[1]?.file).toBe('schemas/ghost-2.json');
  });

  it('recreates schemas/ when the folder was deleted', async () => {
    const { storage, project } = await setup(new MemoryStorage());

    await storage.remove('/projects/chat-app/schemas');
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]?.file).toBe('schemas/overview.json');
  });

  it.each([[''], ['  \t ']])('refuses the title %j and writes nothing', async (title) => {
    const { storage, project } = await setup(new MemoryStorage());
    const before = await storage.readText('/projects/chat-app/project.json');
    const result = await createSchema({ adapter: storage, project }, title, clockAt(SECOND_DAY));

    expect(result).toEqual({
      ok: false,
      error: { code: 'invalid_name', path: '/projects/chat-app' },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([]);
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
  });

  it('writes the schema file first: when project.json fails, the file is there and the project is unchanged', async () => {
    const { storage, project } = await setup(createScriptedStorage());

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await createSchema(
      { adapter: storage, project },
      'Overview',
      clockAt(SECOND_DAY),
    );

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: '/projects/chat-app/project.json', storageCode: 'io' },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['overview.json']);
    storage.clearFailures();
    expect(unwrap(await openProject(storage, project.dir))).toEqual(project);
  });

  it('when the schema file fails, project.json is not touched and no entry appears', async () => {
    const { storage, project } = await setup(createScriptedStorage());

    storage.failOn('writeText', { match: isSchemaFile, times: Infinity });
    const before = await storage.readText('/projects/chat-app/project.json');

    const result = await createSchema(
      { adapter: storage, project },
      'Overview',
      clockAt(SECOND_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([]);
  });
});

describe('renameSchema', () => {
  it('changes the name in the manifest and in the file, and keeps the file name', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    deepFreeze(first.project);

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project: first.project },
        { schemaId: first.schema.id, name: 'Обзор системы' },
        clockAt(THIRD_DAY),
      ),
    );

    expect(renamed.manifest.schemas).toEqual([
      {
        id: first.schema.id,
        file: 'schemas/overview.json',
        name: 'Обзор системы',
        updatedAt: THIRD_DAY,
      },
    ]);
    expect(renamed.manifest.updatedAt).toBe(THIRD_DAY);
    expect(first.project.manifest.schemas[0]?.name).toBe('Overview');
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['overview.json']);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened).toEqual(renamed);
    expect(unwrap(await loadSchema(storage, reopened, first.schema.id)).name).toBe('Обзор системы');
  });

  it('keeps nodes and unknown fields of the schema', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const edited = {
      ...created.schema,
      nodes: [{ id: 'n_a', type: 'service', name: 'API', futureField: 7 }],
      layout: { nodes: { n_a: { x: 1, y: 2 } }, edges: {} },
      extra: { keep: true },
    } as SchemaFile;
    const saved = unwrap(
      await saveSchema({ adapter: storage, project: created.project }, edited, clockAt(THIRD_DAY)),
    );

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project: saved },
        { schemaId: edited.id, name: 'New' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(unwrap(await loadSchema(storage, renamed, edited.id))).toEqual({
      ...edited,
      name: 'New',
    });
  });

  it('refuses an unknown id and an empty name, writing nothing', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const before = await storage.readText('/projects/chat-app/project.json');

    expect(
      await renameSchema(
        { adapter: storage, project: created.project },
        { schemaId: 'sch_nope', name: 'X' },
        clockAt(THIRD_DAY),
      ),
    ).toEqual({
      ok: false,
      error: { code: 'schema_not_found', path: '/projects/chat-app', schemaId: 'sch_nope' },
    });
    expect(
      await renameSchema(
        { adapter: storage, project: created.project },
        { schemaId: created.schema.id, name: '  ' },
        clockAt(THIRD_DAY),
      ),
    ).toEqual({
      ok: false,
      error: { code: 'invalid_name', path: '/projects/chat-app' },
    });
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
  });

  it('reports not_found when the schema file is missing', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    await storage.remove('/projects/chat-app/schemas/overview.json');
    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'X' },
      clockAt(THIRD_DAY),
    );

    expect(result).toEqual({
      ok: false,
      error: { code: 'not_found', path: '/projects/chat-app/schemas/overview.json' },
    });
  });

  it('reports corrupt when the schema file is broken, and leaves it alone', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    await storage.writeText('/projects/chat-app/schemas/overview.json', '{ broken');
    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'X' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'corrupt' } });
    expect(await storage.readText('/projects/chat-app/schemas/overview.json')).toBe('{ broken');
  });

  it('when project.json fails, the manifest on disk keeps the old name and every entry still has its file', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'New' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(unwrap(await openProject(storage, project.dir))).toEqual(created.project);
    expect(unwrap(await loadSchema(storage, created.project, created.schema.id)).id).toBe(
      created.schema.id,
    );
  });

  it('when project.json fails, the schema file goes back byte for byte, so both names stay the old one', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const file = '/projects/chat-app/schemas/overview.json';
    const raw = `{ "extra": [1,  2],\n${(await storage.readText(file)).trimStart().slice(1)}`;

    await storage.writeText(file, raw);
    const manifestBefore = await storage.readText('/projects/chat-app/project.json');

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'New' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(await storage.readText(file)).toBe(raw);
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(manifestBefore);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened.manifest.schemas[0]?.name).toBe('Overview');
    expect(unwrap(await loadSchema(storage, reopened, created.schema.id)).name).toBe('Overview');
  });

  const BOM = [0xef, 0xbb, 0xbf];

  it.each<[string, (ascii: Uint8Array) => number[]]>([
    ['with a leading BOM', (ascii) => [...BOM, ...ascii]],
    ['without a BOM', (ascii) => [...ascii]],
    [
      'with an invalid UTF-8 byte inside the name',
      (ascii) => {
        const inName = new TextDecoder().decode(ascii).indexOf('Overview') + 1;

        return [...ascii.slice(0, inName), 0xff, ...ascii.slice(inName)];
      },
    ],
  ])('when project.json fails, a schema file %s gets its own bytes back', async (_case, make) => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const file = '/projects/chat-app/schemas/overview.json';
    const bytes = make(await storage.readBytes(file));

    await storage.writeBytes(file, new Uint8Array(bytes));
    storage.failOn('writeText', { match: isManifestPath, times: Infinity });
    const start = storage.log.length;

    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'New' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    expect([...(await storage.readBytes(file))]).toEqual(bytes);
    // The new name, then the old bytes back: the file was really replaced in between
    const writes = storage.log
      .slice(start)
      .filter(({ op, path }) => path === file && (op === 'writeText' || op === 'writeBytes'));

    expect(writes).toHaveLength(2);
  });

  it('when the rollback fails too, the original project.json error comes back and nothing throws', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });
    let rollbacks = 0;

    storage.writeBytes = async (path) => {
      if (isSchemaFile(path)) {
        rollbacks += 1;
      }

      throw new StorageError('io', 'injected rollback failure', { path });
    };

    const result = await renameSchema(
      { adapter: storage, project: created.project },
      { schemaId: created.schema.id, name: 'New' },
      clockAt(THIRD_DAY),
    );

    expect(rollbacks).toBe(1);
    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: '/projects/chat-app/project.json', storageCode: 'io' },
    });
  });
});

describe('deleteSchema', () => {
  async function twoSchemas<Adapter extends StorageAdapter>(storage: Adapter) {
    const { project } = await setup(storage);
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema(
        { adapter: storage, project: first.project },
        'Messages',
        clockAt(SECOND_DAY),
      ),
    );

    return { storage, project: second.project, first: first.schema, second: second.schema };
  }

  it('removes the entry and the file, keeps the other schema', async () => {
    const { storage, project, first, second } = await twoSchemas(new MemoryStorage());

    deepFreeze(project);

    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, first.id, clockAt(THIRD_DAY)),
    );

    expect(next.manifest.schemas).toEqual([
      { id: second.id, file: 'schemas/messages.json', name: 'Messages', updatedAt: SECOND_DAY },
    ]);
    expect(next.manifest.updatedAt).toBe(THIRD_DAY);
    expect(project.manifest.schemas).toHaveLength(2);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['messages.json']);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened).toEqual(next);
    expect(unwrap(await loadSchema(storage, reopened, second.id))).toEqual(second);
    expect(await loadSchema(storage, reopened, first.id)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', schemaId: first.id },
    });
  });

  it('a unknown id is refused and nothing changes', async () => {
    const { storage, project } = await twoSchemas(new MemoryStorage());
    const before = await storage.readText('/projects/chat-app/project.json');
    const result = await deleteSchema(
      { adapter: storage, project },
      'sch_nope',
      clockAt(THIRD_DAY),
    );

    expect(result).toEqual({
      ok: false,
      error: { code: 'schema_not_found', path: '/projects/chat-app', schemaId: 'sch_nope' },
    });
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'messages.json',
      'overview.json',
    ]);
  });

  it('updates project.json first: when it fails, the file is still there and the entry too', async () => {
    const { storage, project, first } = await twoSchemas(createScriptedStorage());

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await deleteSchema({ adapter: storage, project }, first.id, clockAt(THIRD_DAY));

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'messages.json',
      'overview.json',
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(project);
  });

  it('when removing the file fails, the project is already consistent; the stray file is not reused', async () => {
    const { storage, project, first, second } = await twoSchemas(createScriptedStorage());

    storage.failOn('remove', { times: Infinity });

    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, first.id, clockAt(THIRD_DAY)),
    );

    expect(next.manifest.schemas).toEqual([
      { id: second.id, file: 'schemas/messages.json', name: 'Messages', updatedAt: SECOND_DAY },
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(next);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'messages.json',
      'overview.json',
    ]);
    storage.clearFailures();
    const again = unwrap(
      await createSchema({ adapter: storage, project: next }, 'Overview', clockAt(FOURTH_DAY)),
    );

    expect(again.project.manifest.schemas[1]?.file).toBe('schemas/overview-2.json');
  });

  it('works when the file is already gone', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    await storage.remove('/projects/chat-app/schemas/overview.json');
    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, first.id, clockAt(THIRD_DAY)),
    );

    expect(next.manifest.schemas).toHaveLength(1);
  });
});

describe('loadSchema and saveSchema', () => {
  it('refuses a file whose id differs from its manifest entry, and leaves every file alone', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Alpha', clockAt(SECOND_DAY)),
    );
    const original = '/projects/chat-app/schemas/alpha.json';
    const copy = '/projects/chat-app/schemas/copy.json';

    await storage.writeText(copy, await storage.readText(original));
    const manifestPath = '/projects/chat-app/project.json';
    const manifest = JSON.parse(await storage.readText(manifestPath)) as {
      schemas: { id: string; file: string; name: string; updatedAt: string }[];
    };

    manifest.schemas.push({
      id: 'sch_copy0001',
      file: 'schemas/copy.json',
      name: 'Copy',
      updatedAt: SECOND_DAY,
    });
    await storage.writeText(manifestPath, JSON.stringify(manifest));
    const reopened = unwrap(await openProject(storage, project.dir));
    const before = await storage.readText(original);
    const copyBefore = await storage.readText(copy);

    const result = await loadSchema(storage, reopened, 'sch_copy0001');

    const holds = { name: created.schema.name, isListed: true };

    expect(result).toEqual({ ok: false, error: { code: 'corrupt', path: copy, holds } });
    expect(await storage.readText(original)).toBe(before);
    expect(await storage.readText(copy)).toBe(copyBefore);
    expect(unwrap(await loadSchema(storage, reopened, created.schema.id)).id).toBe(
      created.schema.id,
    );
  });

  it('saves a schema, sets updatedAt in project.json, and reads it back', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    deepFreeze(created.project);
    const edited: SchemaFile = {
      ...created.schema,
      nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
      layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
    };

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: created.project }, edited, clockAt(THIRD_DAY)),
    );

    expect(saved.manifest).toEqual({
      ...created.project.manifest,
      updatedAt: THIRD_DAY,
      schemas: [
        { id: edited.id, file: 'schemas/overview.json', name: 'Overview', updatedAt: THIRD_DAY },
      ],
    });
    expect(created.project.manifest.updatedAt).toBe(SECOND_DAY);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened.manifest.updatedAt).toBe(THIRD_DAY);
    expect(unwrap(await loadSchema(storage, reopened, edited.id))).toEqual(edited);
  });

  it('a changed schema.name goes into project.json and the file; openProject returns it', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema(
        { adapter: storage, project: created.project },
        'Other',
        clockAt(SECOND_DAY),
      ),
    );
    const edited: SchemaFile = { ...created.schema, name: 'Big picture' };

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: second.project }, edited, clockAt(THIRD_DAY)),
    );

    expect(saved.manifest.schemas).toEqual([
      {
        id: created.schema.id,
        file: 'schemas/overview.json',
        name: 'Big picture',
        updatedAt: THIRD_DAY,
      },
      { id: second.schema.id, file: 'schemas/other.json', name: 'Other', updatedAt: SECOND_DAY },
    ]);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened.manifest).toEqual(saved.manifest);
    expect(reopened.manifest.schemas[0]?.name).toBe('Big picture');
    expect(unwrap(await loadSchema(storage, reopened, edited.id)).name).toBe('Big picture');
  });

  it('refuses a schema that is not in the project, without creating a file', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const stranger: SchemaFile = {
      formatVersion: 1,
      id: 'sch_stranger',
      kind: 'architecture',
      name: 'Stranger',
      nodes: [],
      edges: [],
      layout: { nodes: {}, edges: {} },
    };
    const before = await storage.readText('/projects/chat-app/project.json');

    const result = await saveSchema({ adapter: storage, project }, stranger, clockAt(THIRD_DAY));

    expect(result).toEqual({
      ok: false,
      error: { code: 'schema_not_found', path: '/projects/chat-app', schemaId: 'sch_stranger' },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([]);
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
  });

  it('a failed write leaves the old file and the old updatedAt', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    storage.failOn('writeText', { match: isSchemaFile, times: Infinity });

    const result = await saveSchema(
      { adapter: storage, project: created.project },
      { ...created.schema, name: 'Changed' },
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(unwrap(await openProject(storage, project.dir))).toEqual(created.project);
    expect(unwrap(await loadSchema(storage, created.project, created.schema.id))).toEqual(
      created.schema,
    );
  });

  it('when project.json fails, the schema file keeps the new data and the next save aligns the name', async () => {
    const { storage, project } = await setup(createScriptedStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const edited: SchemaFile = {
      ...created.schema,
      name: 'Big picture',
      nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
      layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
    };

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await saveSchema(
      { adapter: storage, project: created.project },
      edited,
      clockAt(THIRD_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened).toEqual(created.project);
    expect(unwrap(await loadSchema(storage, reopened, edited.id))).toEqual(edited);

    const healed = unwrap(
      await saveSchema({ adapter: storage, project: reopened }, edited, clockAt(FOURTH_DAY)),
    );

    expect(healed.manifest.schemas[0]?.name).toBe('Big picture');
    expect(unwrap(await openProject(storage, project.dir))).toEqual(healed);
  });

  it('loadSchema: unknown id, missing file, broken file, newer file', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const file = '/projects/chat-app/schemas/overview.json';
    const id = created.schema.id;

    expect(await loadSchema(storage, created.project, 'sch_nope')).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', schemaId: 'sch_nope' },
    });

    await storage.writeText(file, '{ "formatVersion": 2, "id": "x" }');
    expect(await loadSchema(storage, created.project, id)).toMatchObject({
      ok: false,
      error: { code: 'newer_version', path: file },
    });

    await storage.writeText(file, '[]');
    expect(await loadSchema(storage, created.project, id)).toMatchObject({
      ok: false,
      error: { code: 'corrupt', path: file, formatErrors: [{ code: 'invalid_shape' }] },
    });

    await storage.remove(file);
    expect(await loadSchema(storage, created.project, id)).toEqual({
      ok: false,
      error: { code: 'not_found', path: file },
    });
  });

  describe('a manifest entry that points outside schemas/', () => {
    const cases = [
      '../outside.json',
      '/outside.json',
      'schemas/../outside.json',
      'schemas/./a.json',
      'schemas/',
      'schemas',
      'other/a.json',
      '',
    ];

    it.each(cases)(
      'is refused by every operation, nothing is read, written or removed: %j',
      async (file) => {
        const storage = new MemoryStorage();
        const { project } = await setup(storage);

        await storage.writeText('/projects/outside.json', 'precious');
        const tainted: Project = {
          dir: project.dir,
          manifest: { ...project.manifest, schemas: [{ id: 'sch_bad', file, name: 'Bad' }] },
        };
        const schema: SchemaFile = {
          formatVersion: 1,
          id: 'sch_bad',
          kind: 'architecture',
          name: 'Bad',
          nodes: [],
          edges: [],
          layout: { nodes: {}, edges: {} },
        };
        const before = await storage.readText('/projects/chat-app/project.json');

        const results = [
          await loadSchema(storage, tainted, 'sch_bad'),
          await saveSchema({ adapter: storage, project: tainted }, schema, clockAt(THIRD_DAY)),
          await renameSchema(
            { adapter: storage, project: tainted },
            { schemaId: 'sch_bad', name: 'New' },
            clockAt(THIRD_DAY),
          ),
          await deleteSchema({ adapter: storage, project: tainted }, 'sch_bad', clockAt(THIRD_DAY)),
        ];

        for (const result of results) {
          expect(result).toMatchObject({
            ok: false,
            error: { code: 'unsafe_path', schemaId: 'sch_bad' },
          });
        }

        expect(await storage.readText('/projects/outside.json')).toBe('precious');
        expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
        expect(await names(storage, '/projects/chat-app')).toEqual(['project.json', 'schemas']);
      },
    );
  });
});

describe('the whole round trip', () => {
  it('create a project, two schemas, rename one, delete one, read everything again', async () => {
    const firstDayClock = clockAt(FIRST_DAY);
    const time = clockAt(SECOND_DAY);
    const later = clockAt(THIRD_DAY);
    const last = clockAt(FOURTH_DAY);
    const storage = new MemoryStorage();
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'Chat App' }, firstDayClock),
    );
    const overview = unwrap(await createSchema({ adapter: storage, project }, 'Overview', time));
    const messages = unwrap(
      await createSchema({ adapter: storage, project: overview.project }, 'Message exchange', time),
    );
    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project: messages.project },
        { schemaId: messages.schema.id, name: 'Messages' },
        later,
      ),
    );
    const final = unwrap(
      await deleteSchema({ adapter: storage, project: renamed }, overview.schema.id, last),
    );

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing).toHaveLength(1);
    expect(listing[0]).toEqual({ dir: '/projects/chat-app', manifest: final.manifest });
    expect(final.manifest.updatedAt).toBe(FOURTH_DAY);
    expect(final.manifest.createdAt).toBe(FIRST_DAY);
    expect(final.manifest.schemas).toEqual([
      {
        id: messages.schema.id,
        file: 'schemas/message-exchange.json',
        name: 'Messages',
        updatedAt: THIRD_DAY,
      },
    ]);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['message-exchange.json']);
    expect(unwrap(await loadSchema(storage, final, messages.schema.id))).toEqual({
      ...messages.schema,
      name: 'Messages',
    });
  });
});

describe('the date of a schema entry', () => {
  const MANIFEST = '/projects/chat-app/project.json';

  async function twoSchemas<Adapter extends StorageAdapter>(storage: Adapter) {
    const { project } = await setup(storage);
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema(
        { adapter: storage, project: first.project },
        'Messages',
        clockAt(THIRD_DAY),
      ),
    );

    return { storage, project: second.project, first: first.schema, second: second.schema };
  }

  it('createSchema writes updatedAt of the new entry, and the project date equals it', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Overview', clockAt(SECOND_DAY)),
    );

    expect(created.project.manifest.schemas[0]?.updatedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(created.project.manifest.updatedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(await storage.readText(MANIFEST)).toContain('"updatedAt": "2026-01-02T03:04:05.000Z"\n');
  });

  it('saveSchema changes the date of its own schema only', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    const saved = unwrap(
      await saveSchema({ adapter: storage, project }, first, clockAt(FOURTH_DAY)),
    );

    expect(saved.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-04T09:10:11.000Z',
      '2026-01-03T06:07:08.000Z',
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(saved);
  });

  it('renameSchema changes the date of its own schema only', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project },
        { schemaId: first.id, name: 'Big' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(renamed.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-04T09:10:11.000Z',
      '2026-01-03T06:07:08.000Z',
    ]);
  });

  it('deleteSchema leaves the dates of the other schemas alone', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, first.id, clockAt(FOURTH_DAY)),
    );

    expect(next.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-03T06:07:08.000Z',
    ]);
  });

  it('a project without the field opens as it is; a save gives the field to that schema only', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());
    const old = JSON.parse(await storage.readText(MANIFEST)) as {
      schemas: Record<string, unknown>[];
    };

    old.schemas.forEach((entry) => delete entry['updatedAt']);
    await storage.writeText(MANIFEST, JSON.stringify(old));

    const opened = unwrap(await openProject(storage, project.dir));

    expect(opened.manifest.schemas.map((entry) => 'updatedAt' in entry)).toEqual([false, false]);

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: opened }, first, clockAt(FOURTH_DAY)),
    );

    expect(saved.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-04T09:10:11.000Z',
      undefined,
    ]);
    expect(saved.manifest.schemas[1] && 'updatedAt' in saved.manifest.schemas[1]).toBe(false);
  });

  it('keeps unknown fields of an entry when its date changes', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());
    const raw = JSON.parse(await storage.readText(MANIFEST)) as {
      schemas: Record<string, unknown>[];
    };

    raw.schemas[0]!['icon'] = 'x';
    await storage.writeText(MANIFEST, JSON.stringify(raw));
    const opened = unwrap(await openProject(storage, project.dir));

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: opened }, first, clockAt(FOURTH_DAY)),
    );

    expect(saved.manifest.schemas[0]).toMatchObject({
      icon: 'x',
      updatedAt: '2026-01-04T09:10:11.000Z',
    });
  });

  it('when project.json cannot be written, renameSchema leaves the old dates on disk', async () => {
    const { storage, project, first } = await twoSchemas(createScriptedStorage());
    const before = await storage.readText(MANIFEST);

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: first.id, name: 'Big' },
      clockAt(FOURTH_DAY),
    );

    expect(result.ok).toBe(false);
    storage.clearFailures();
    expect(await storage.readText(MANIFEST)).toBe(before);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-02T03:04:05.000Z',
      '2026-01-03T06:07:08.000Z',
    ]);
  });

  it('when project.json cannot be written, saveSchema returns the error and the file holds the data', async () => {
    const { storage, project, first } = await twoSchemas(createScriptedStorage());
    const before = await storage.readText(MANIFEST);

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });

    const result = await saveSchema(
      { adapter: storage, project },
      { ...first, kind: 'changed' },
      clockAt(FOURTH_DAY),
    );

    expect(result.ok).toBe(false);
    storage.clearFailures();
    expect(await storage.readText(MANIFEST)).toBe(before);
    expect(unwrap(await loadSchema(storage, project, first.id)).kind).toBe('changed');
  });
});

describe('a project.json changed by another writer since this copy was read', () => {
  const MANIFEST = '/projects/chat-app/project.json';

  /** `stale` is writer B's copy: it knows One only. Writer A then adds Two on disk from the same copy. */
  async function writerAAddedTwo<Adapter extends StorageAdapter>(storage: Adapter) {
    const { project: empty } = await setup(storage);
    const one = unwrap(
      await createSchema({ adapter: storage, project: empty }, 'One', clockAt(SECOND_DAY)),
    );
    const stale = one.project;
    const two = unwrap(
      await createSchema({ adapter: storage, project: stale }, 'Two', clockAt(THIRD_DAY)),
    );

    return { storage, stale, one: one.schema, two: two.schema };
  }

  const ids = (project: Project): string[] => project.manifest.schemas.map((entry) => entry.id);
  const onDiskIds = async (storage: StorageAdapter): Promise<string[]> =>
    (JSON.parse(await storage.readText(MANIFEST)) as { schemas: { id: string }[] }).schemas.map(
      (entry) => entry.id,
    );

  it('saveSchema keeps the schema the other writer added, and its file opens', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());

    deepFreeze(stale);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: stale },
        { ...one, kind: 'changed' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(ids(saved)).toEqual([one.id, two.id]);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id]);
    const reopened = unwrap(await openProject(storage, stale.dir));

    expect(reopened).toEqual(saved);
    expect(unwrap(await loadSchema(storage, reopened, two.id))).toEqual(two);
    expect(unwrap(await loadSchema(storage, reopened, one.id)).kind).toBe('changed');
    // The returned project is no longer a stale copy: the next save of the foreign schema works
    const next = unwrap(
      await saveSchema(
        { adapter: storage, project: saved },
        { ...two, kind: 'again' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(ids(next)).toEqual([one.id, two.id]);
  });

  it('renameSchema keeps the schema the other writer added', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project: stale },
        { schemaId: one.id, name: 'Uno' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(renamed.manifest.schemas.map((entry) => entry.name)).toEqual(['Uno', 'Two']);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id]);
    expect(unwrap(await loadSchema(storage, renamed, two.id))).toEqual(two);
  });

  it('createSchema keeps the schema the other writer added, in the order of the disk, the new one last', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());

    const made = unwrap(
      await createSchema({ adapter: storage, project: stale }, 'Two', clockAt(FOURTH_DAY)),
    );

    expect(ids(made.project)).toEqual([one.id, two.id, made.schema.id]);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id, made.schema.id]);
    const files = made.project.manifest.schemas.map((entry) => entry.file);

    expect(new Set(files).size).toBe(3);
    expect(unwrap(await loadSchema(storage, made.project, two.id))).toEqual(two);
    expect(unwrap(await loadSchema(storage, made.project, made.schema.id))).toEqual(made.schema);
  });

  it('for an entry in both copies the copy in memory wins; unknown fields of the other writer entries stay', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());
    const raw = JSON.parse(await storage.readText(MANIFEST)) as {
      schemas: Record<string, unknown>[];
    };

    raw.schemas[0]!['name'] = 'Named by A';
    raw.schemas[1]!['icon'] = 'x';
    await storage.writeText(MANIFEST, JSON.stringify(raw));

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: stale },
        { ...one, name: 'Named by B' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(saved.manifest.schemas[0]).toMatchObject({ id: one.id, name: 'Named by B' });
    expect(saved.manifest.schemas[1]).toMatchObject({ id: two.id, icon: 'x' });
  });

  it('deleteSchema does not bring the deleted entry back (it is still on disk) and keeps the schema the other writer added', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());
    const createdX = unwrap(
      await createSchema({ adapter: storage, project: stale }, 'Gone', clockAt(THIRD_DAY)),
    );
    // Writer B: knows One and Gone, not Two (A added Two before Gone was made)
    const project: Project = {
      dir: stale.dir,
      manifest: {
        ...createdX.project.manifest,
        schemas: createdX.project.manifest.schemas.filter((entry) => entry.id !== two.id),
      },
    };

    expect(ids(project)).toEqual([one.id, createdX.schema.id]);
    expect(await onDiskIds(storage)).toContain(createdX.schema.id);

    const next = unwrap(
      await deleteSchema({ adapter: storage, project }, createdX.schema.id, clockAt(FOURTH_DAY)),
    );

    expect(ids(next)).toEqual([one.id, two.id]);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id]);
    expect(unwrap(await loadSchema(storage, next, two.id))).toEqual(two);
  });

  it('an entry deleted by this writer earlier does not come back on a later write', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());
    const afterDelete = unwrap(
      await deleteSchema({ adapter: storage, project: stale }, one.id, clockAt(FOURTH_DAY)),
    );

    expect(ids(afterDelete)).toEqual([two.id]);

    const created = unwrap(
      await createSchema({ adapter: storage, project: afterDelete }, 'Three', clockAt(FOURTH_DAY)),
    );

    expect(ids(created.project)).toEqual([two.id, created.schema.id]);
    expect(ids(created.project)).not.toContain(one.id);
  });

  it.each([
    ['broken JSON', '{not json', 'corrupt'],
    ['not a project', '{"hello":1}', 'corrupt'],
    ['a newer format', JSON.stringify({ formatVersion: 99, schemas: [] }), 'newer_version'],
  ])(
    'a manifest on disk that is %s is not overwritten: saveSchema is refused with manifest_unreadable',
    async (_, text, reason) => {
      const { storage, stale, one } = await writerAAddedTwo(new MemoryStorage());

      await storage.writeText(MANIFEST, text);

      const saved = await saveSchema(
        { adapter: storage, project: stale },
        { ...one, kind: 'changed' },
        clockAt(FOURTH_DAY),
      );

      const error = { code: 'manifest_unreadable', reason, path: MANIFEST };

      if (reason !== 'newer_version') {
        Object.assign(error, { isSchemaWritten: true });
      }

      expect(saved).toEqual({ ok: false, error });
      expect(await storage.readText(MANIFEST)).toBe(text);
    },
  );

  it('a missing manifest is written as before', async () => {
    const { storage, stale, one } = await writerAAddedTwo(new MemoryStorage());

    await storage.remove(MANIFEST);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: stale },
        { ...one, kind: 'changed' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(ids(saved)).toEqual([one.id]);
    expect(await onDiskIds(storage)).toEqual([one.id]);
  });
});

describe('a schema that another writer deleted, moved or gave the name of (SSD-789)', () => {
  const MANIFEST = '/projects/chat-app/project.json';
  const DIR = '/projects/chat-app';

  interface Entry {
    id: string;
    file: string;
    name: string;
  }

  const onDisk = async (storage: StorageAdapter): Promise<Entry[]> =>
    (JSON.parse(await storage.readText(MANIFEST)) as { schemas: Entry[] }).schemas;
  const paths = async (storage: StorageAdapter): Promise<string[]> =>
    (await onDisk(storage)).map((entry) => entry.file);
  const putEntries = async (storage: StorageAdapter, entries: Entry[]): Promise<void> => {
    const raw = JSON.parse(await storage.readText(MANIFEST)) as Record<string, unknown>;

    await storage.writeText(MANIFEST, JSON.stringify({ ...raw, schemas: entries }));
  };

  const textOf = (storage: StorageAdapter, file: string): Promise<string> =>
    storage.readText(`${DIR}/${file}`);
  const files = (storage: StorageAdapter): Promise<string[]> => names(storage, `${DIR}/schemas`);

  /** `stale` knows X (`schemas/x.json`) and Z. The other writer deleted X and made Y, which took `x.json`. */
  async function namesake() {
    const storage = createScriptedStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );
    const created = unwrap(
      await createSchema({ adapter: storage, project: createdX.project }, 'z', clockAt(SECOND_DAY)),
    );
    const stale = created.project;
    const without = unwrap(
      await deleteSchema(
        { adapter: storage, project: stale },
        createdX.schema.id,
        clockAt(THIRD_DAY),
      ),
    );
    const createdY = unwrap(
      await createSchema({ adapter: storage, project: without }, 'x', clockAt(THIRD_DAY)),
    );
    const theirs = await textOf(storage, 'schemas/x.json');

    return {
      storage,
      stale,
      schemaX: createdX.schema,
      schemaY: createdY.schema,
      schemaZ: created.schema,
      theirs,
    };
  }

  it('saveSchema puts it under the next free name and leaves the file of the taker byte for byte', async () => {
    const { storage, stale, schemaX, schemaY, schemaZ, theirs } = await namesake();

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: stale },
        { ...schemaX, kind: 'changed' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(await textOf(storage, 'schemas/x.json')).toBe(theirs);
    expect(await paths(storage)).toEqual(['schemas/z.json', 'schemas/x.json', 'schemas/x-2.json']);
    expect((await onDisk(storage)).map((listedEntry) => listedEntry.id)).toEqual([
      schemaZ.id,
      schemaY.id,
      schemaX.id,
    ]);
    const reopened = unwrap(await openProject(storage, saved.dir));

    expect(unwrap(await loadSchema(storage, reopened, schemaX.id)).kind).toBe('changed');
    expect(unwrap(await loadSchema(storage, reopened, schemaY.id))).toEqual(schemaY);
  });

  it('a write of another schema keeps one entry per file; the lost one stays in memory under a free name', async () => {
    const { storage, stale, schemaX, schemaY, schemaZ } = await namesake();

    const saved = unwrap(
      await saveSchema({ adapter: storage, project: stale }, schemaZ, clockAt(FOURTH_DAY)),
    );

    expect(await paths(storage)).toEqual(['schemas/z.json', 'schemas/x.json']);
    expect(saved.manifest.schemas.map((listedEntry) => [listedEntry.id, listedEntry.file])).toEqual(
      [
        [schemaZ.id, 'schemas/z.json'],
        [schemaY.id, 'schemas/x.json'],
        [schemaX.id, 'schemas/x-2.json'],
      ],
    );
  });

  it('renameSchema of it is refused and writes nothing', async () => {
    const { storage, stale, schemaX, theirs } = await namesake();
    const before = await storage.readText(MANIFEST);

    const result = await renameSchema(
      { adapter: storage, project: stale },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(await textOf(storage, 'schemas/x.json')).toBe(theirs);
    expect(await storage.readText(MANIFEST)).toBe(before);
  });

  it.each(['schemas/x.json', 'schemas/X.json'])(
    'createSchema takes no name an entry of the disk holds without a file (%s)',
    async (file) => {
      const storage = new MemoryStorage();
      const { project } = await setup(storage);

      await putEntries(storage, [{ id: 'sch_other', file, name: 'Other' }]);

      const made = unwrap(
        await createSchema({ adapter: storage, project }, 'x', clockAt(FOURTH_DAY)),
      );

      expect(made.project.manifest.schemas.map((listedEntry) => listedEntry.file)).toEqual([
        file,
        'schemas/x-2.json',
      ]);
    },
  );

  /** The other writer acts right after the operation under test has read `project.json` for the first time. */
  const afterFirstRead = (
    storage: ScriptedStorage<MemoryStorage>,
    act: () => Promise<void>,
  ): void => {
    const read = storage.readText.bind(storage);
    let reads = 0;

    storage.readText = async (path) => {
      const text = await read(path);

      if (path === MANIFEST && ++reads === 1) {
        await act();
      }

      return text;
    };
  };

  async function single() {
    const storage = createScriptedStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );
    const takeOver = async (): Promise<void> => {
      await putEntries(storage.inner as unknown as ScriptedStorage<MemoryStorage>, [
        { id: 'sch_y', file: 'schemas/x.json', name: 'Y' },
      ]);
    };

    return { storage, project: createdX.project, schemaX: createdX.schema, takeOver };
  }

  it('the path given away between the two reads of a save: the next free name, the own file left there removed', async () => {
    const { storage, project, schemaX, takeOver } = await single();

    afterFirstRead(storage, takeOver);

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'changed' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(await paths(storage)).toEqual(['schemas/x.json', 'schemas/x-2.json']);
    expect(await files(storage)).toEqual(['x-2.json']);
  });

  it('the path given away between the two reads of a rename: refused, project.json as the other left it', async () => {
    const { storage, project, schemaX, takeOver } = await single();
    let theirs = '';

    afterFirstRead(storage, async () => {
      await takeOver();
      theirs = await storage.inner.readText(MANIFEST);
    });

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(await storage.readText(MANIFEST)).toBe(theirs);
    expect(await files(storage)).toEqual([]);
  });

  it('a path corrected on disk is the one written, renamed and deleted', async () => {
    const storage = new MemoryStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );

    await storage.writeText(`${DIR}/schemas/moved.json`, await textOf(storage, 'schemas/x.json'));
    await storage.remove(`${DIR}/schemas/x.json`);
    await putEntries(storage, [{ id: createdX.schema.id, file: 'schemas/moved.json', name: 'x' }]);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: createdX.project },
        { ...createdX.schema, kind: 'k' },
        clockAt(FOURTH_DAY),
      ),
    );

    unwrap(
      await renameSchema(
        { adapter: storage, project: createdX.project },
        { schemaId: createdX.schema.id, name: 'New' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(saved.manifest.schemas[0]!.file).toBe('schemas/moved.json');
    expect(await files(storage)).toEqual(['moved.json']);
    unwrap(
      await deleteSchema(
        { adapter: storage, project: createdX.project },
        createdX.schema.id,
        clockAt(FOURTH_DAY),
      ),
    );
    expect(await files(storage)).toEqual([]);
  });

  it.each(['schemas/../../other/a.json', 'project.json'])(
    'a path of the disk outside schemas/ is refused by save, rename and delete (%s)',
    async (file) => {
      const storage = createScriptedStorage();
      const { project } = await setup(storage);
      const createdX = unwrap(
        await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
      );

      await putEntries(storage, [{ id: createdX.schema.id, file, name: 'x' }]);
      storage.log.length = 0;

      for (const result of [
        await saveSchema(
          { adapter: storage, project: createdX.project },
          createdX.schema,
          clockAt(FOURTH_DAY),
        ),
        await renameSchema(
          { adapter: storage, project: createdX.project },
          { schemaId: createdX.schema.id, name: 'New' },
          clockAt(FOURTH_DAY),
        ),
        await deleteSchema(
          { adapter: storage, project: createdX.project },
          createdX.schema.id,
          clockAt(FOURTH_DAY),
        ),
      ]) {
        expect(result).toMatchObject({ ok: false, error: { code: 'unsafe_path' } });
      }

      expect(storage.log.filter((call) => /^(write|remove|mkdir)/.test(call.op))).toEqual([]);
    },
  );

  /** X is gone from `project.json`; `put` are the files lying in `schemas/` besides what the save made. */
  const gone = async (put: Record<string, string>) => {
    const storage = createScriptedStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );

    await putEntries(storage, []);

    for (const [name, text] of Object.entries(put)) {
      await storage.writeText(`${DIR}/schemas/${name}`, text);
    }

    return { storage, project: createdX.project, schemaX: createdX.schema };
  };

  const third = JSON.stringify({ id: 'sch_third', schemaId: 'sch_third' });

  it.each<[string, Record<string, string>, string]>([
    ['its own file', {}, 'x.json'],
    ['the file of a third schema', { 'x.json': third }, 'x-2.json'],
    ['a file that does not say whose it is', { 'x.json': '{' }, 'x-2.json'],
    [
      'a foreign contracts file under the next name',
      { 'x.json': third, 'x-2.contracts.json': third },
      'x-3.json',
    ],
    ['a foreign file under the next name', { 'x.json': third, 'x-2.json': third }, 'x-3.json'],
  ])('gone, with %s: saved into %#', async (_, put, name) => {
    const { storage, project, schemaX } = await gone(put);

    unwrap(await saveSchema({ adapter: storage, project }, schemaX, clockAt(FOURTH_DAY)));

    expect(await paths(storage)).toEqual([`schemas/${name}`]);

    for (const [file, text] of Object.entries(put)) {
      expect(await textOf(storage, `schemas/${file}`)).toBe(text);
    }
  });

  it.each<[string, string]>([
    ['a newer format', 'newer_version'],
    ['unreadable', 'io'],
  ])('gone and its own file is %s: %s, nothing written', async (_, code) => {
    const { storage, project, schemaX } = await gone({});

    if (code === 'io') {
      storage.failOn('readBytes', { match: (path) => path.endsWith('/x.json') });
    } else {
      await storage.writeText(
        `${DIR}/schemas/x.json`,
        JSON.stringify({ ...schemaX, formatVersion: schemaX.formatVersion + 1 }),
      );
    }

    storage.log.length = 0;

    const result = await saveSchema({ adapter: storage, project }, schemaX, clockAt(FOURTH_DAY));

    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(storage.log.filter((call) => call.op.startsWith('write'))).toEqual([]);
  });

  it.each([
    ['still holds the lost schema', null],
    ['does not say whose it is', '{'],
  ])(
    'a lost entry whose path the disk gives to another is not written, though the file %s',
    async (_, text) => {
      const { storage, project, takeOver } = await single();
      const created = unwrap(
        await createSchema({ adapter: storage, project }, 'z', clockAt(SECOND_DAY)),
      );

      await takeOver();

      if (text !== null) {
        await storage.writeText(`${DIR}/schemas/x.json`, text);
      }

      unwrap(
        await saveSchema(
          { adapter: storage, project: created.project },
          created.schema,
          clockAt(FOURTH_DAY),
        ),
      );

      // Z is lost too and comes back with its own file
      expect((await onDisk(storage)).map((listedEntry) => listedEntry.id)).toEqual([
        'sch_y',
        created.schema.id,
      ]);
    },
  );

  it('a write of another schema brings back a lost entry only with its own file; names come from the disk', async () => {
    const storage = new MemoryStorage();
    const { project } = await setup(storage);
    const first = unwrap(
      await createSchema({ adapter: storage, project }, 'a', clockAt(SECOND_DAY)),
    );
    const second = unwrap(
      await createSchema({ adapter: storage, project: first.project }, 'b', clockAt(SECOND_DAY)),
    );
    const thirdSchema = unwrap(
      await createSchema({ adapter: storage, project: second.project }, 'c', clockAt(SECOND_DAY)),
    );

    await storage.remove(`${DIR}/schemas/b.json`);
    await putEntries(storage, [{ id: first.schema.id, file: 'schemas/a.json', name: 'Theirs' }]);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: thirdSchema.project },
        thirdSchema.schema,
        clockAt(FOURTH_DAY),
      ),
    );

    expect((await onDisk(storage)).map((listedEntry) => listedEntry.name)).toEqual(['Theirs', 'c']);
    expect(saved.manifest.schemas.map((listedEntry) => listedEntry.name)).toEqual([
      'Theirs',
      'b',
      'c',
    ]);
  });
});

interface Hook {
  op: 'readText' | 'writeText';
  file: string;
  at: number[];
}

describe('project.json names another file by the second read of an operation (SSD-789, FR-19)', () => {
  const DIR = '/projects/chat-app';
  const MANIFEST = `${DIR}/project.json`;

  interface Entry {
    id: string;
    file: string;
    name: string;
  }
  type Storage = ScriptedStorage<MemoryStorage>;

  const entries = async (storage: Storage): Promise<Entry[]> =>
    (JSON.parse(await storage.inner.readText(MANIFEST)) as { schemas: Entry[] }).schemas;
  const putEntries = async (storage: Storage, schemas: Entry[]): Promise<void> => {
    const raw = JSON.parse(await storage.inner.readText(MANIFEST)) as Record<string, unknown>;

    await storage.inner.writeText(MANIFEST, JSON.stringify({ ...raw, schemas }));
  };

  const point = async (storage: Storage, id: string, file: string): Promise<void> =>
    putEntries(
      storage,
      (await entries(storage)).map((listedEntry) =>
        listedEntry.id === id ? { ...listedEntry, file } : listedEntry,
      ),
    );
  const textOf = (storage: Storage, file: string): Promise<string> =>
    storage.inner.readText(`${DIR}/${file}`);
  const put = (storage: Storage, file: string, text: string): Promise<void> =>
    storage.inner.writeText(`${DIR}/${file}`, text);
  const files = (storage: Storage): Promise<string[]> => names(storage.inner, `${DIR}/schemas`);
  const schemaAt = async (storage: Storage, file: string): Promise<SchemaFile> =>
    JSON.parse(await textOf(storage, file)) as SchemaFile;

  /** Runs `act` right before each of the calls number `at` of `op` on `file` (of the project folder). */
  const during = (
    storage: Storage,
    { op, file, at }: Hook,
    act: (call: number) => Promise<void>,
  ): void => {
    const real = storage[op].bind(storage) as (path: string, text?: string) => Promise<unknown>;
    let calls = 0;

    storage[op] = (async (path: string, text?: string) => {
      if (path === `${DIR}/${file}` && at.includes(++calls)) {
        await act(calls);
      }

      return real(path, text);
    }) as never;
  };

  /** `act` comes before the write of `file`, or between it and the second read of `project.json`. */
  const around = (storage: Storage, { when, file }: Moment, act: () => Promise<void>): void => {
    if (when === 'before the write') {
      during(storage, { op: 'writeText', file, at: [1] }, act);
    } else {
      during(storage, { op: 'readText', file: 'project.json', at: [2] }, act);
    }
  };

  /** X (`schemas/x.json`) and Z. */
  async function two() {
    const storage = createScriptedStorage();
    const { project } = await setup(storage);
    const createdX = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );
    const created = unwrap(
      await createSchema({ adapter: storage, project: createdX.project }, 'z', clockAt(SECOND_DAY)),
    );
    /** The other program moves the file of X to `moved.json` and corrects its entry. */
    const move = async (): Promise<void> => {
      await put(storage, 'schemas/moved.json', await textOf(storage, 'schemas/x.json'));
      await storage.inner.remove(`${DIR}/schemas/x.json`);
      await point(storage, createdX.schema.id, 'schemas/moved.json');
    };

    storage.log.length = 0;

    return {
      storage,
      project: created.project,
      schemaX: createdX.schema,
      schemaZ: created.schema,
      move,
    };
  }

  it.each(WHEN)('a save, the file moved %s: the edit is where the entry points', async (when) => {
    const { storage, project, schemaX, schemaZ, move } = await two();

    around(storage, { when, file: 'schemas/x.json' }, move);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(
      (await entries(storage)).map((listedEntry) => [listedEntry.id, listedEntry.file]),
    ).toEqual([
      [schemaX.id, 'schemas/moved.json'],
      [schemaZ.id, 'schemas/z.json'],
    ]);
    expect(saved.manifest.schemas[0]!.file).toBe('schemas/moved.json');
    expect((await schemaAt(storage, 'schemas/moved.json')).kind).toBe('edit');
    expect(await files(storage)).toEqual(['moved.json', 'z.json']);
    unwrap(await openProject(storage, project.dir));
  });

  it.each(WHEN)('a rename, the file moved %s: one name in the entry and the file', async (when) => {
    const { storage, project, schemaX, move } = await two();

    around(storage, { when, file: 'schemas/x.json' }, async () => {
      await move();
      const theirs = await schemaAt(storage, 'schemas/moved.json');

      await put(storage, 'schemas/moved.json', JSON.stringify({ ...theirs, kind: 'theirs' }));
    });

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project },
        { schemaId: schemaX.id, name: 'New' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(renamed.manifest.schemas[0]).toMatchObject({ file: 'schemas/moved.json', name: 'New' });
    expect((await entries(storage))[0]).toMatchObject({ name: 'New' });
    expect(await schemaAt(storage, 'schemas/moved.json')).toMatchObject({
      name: 'New',
      kind: 'theirs',
    });
    expect(await files(storage)).toEqual(['moved.json', 'z.json']);
  });

  it('the file left behind is of another schema by then: it stays byte for byte', async () => {
    const { storage, project, schemaX, move } = await two();
    const theirs = JSON.stringify({ ...schemaX, id: 'sch_third' });

    around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
      await move();
      await put(storage, 'schemas/x.json', theirs);
    });

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(await textOf(storage, 'schemas/x.json')).toBe(theirs);
  });

  it('the entry came back while the save was writing x-2.json: saved into x.json, x-2.json removed', async () => {
    const { storage, project, schemaX } = await two();
    const all = await entries(storage);
    const own = await textOf(storage, 'schemas/x.json');

    await putEntries(storage, all.slice(1));
    await put(storage, 'schemas/x.json', JSON.stringify({ ...schemaX, id: 'sch_third' }));

    around(storage, { when: 'after the write', file: 'schemas/x-2.json' }, async () => {
      await put(storage, 'schemas/x.json', own);
      await putEntries(storage, all);
    });

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect((await entries(storage)).map((listedEntry) => listedEntry.file)).toEqual([
      'schemas/x.json',
      'schemas/z.json',
    ]);
    expect((await schemaAt(storage, 'schemas/x.json')).kind).toBe('edit');
    expect(await files(storage)).toEqual(['x.json', 'z.json']);
  });

  it('a rename whose new path has no file: not_found, the old file as it was', async () => {
    const { storage, project, schemaX } = await two();
    const before = await textOf(storage, 'schemas/x.json');
    let theirs = '';

    around(storage, { when: 'before the write', file: 'schemas/x.json' }, async () => {
      await point(storage, schemaX.id, 'schemas/moved.json');
      theirs = await storage.inner.readText(MANIFEST);
    });

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await textOf(storage, 'schemas/x.json')).toBe(before);
    expect(await storage.inner.readText(MANIFEST)).toBe(theirs);
    expect(await files(storage)).toEqual(['x.json', 'z.json']);
  });

  it('a save whose new path leaves schemas/: unsafe_path, the written file stays', async () => {
    const { storage, project, schemaX } = await two();
    let theirs = '';

    around(storage, { when: 'before the write', file: 'schemas/x.json' }, async () => {
      await point(storage, schemaX.id, '../x.json');
      theirs = await storage.inner.readText(MANIFEST);
    });

    const result = await saveSchema(
      { adapter: storage, project },
      { ...schemaX, kind: 'edit' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'unsafe_path' } });
    expect((await schemaAt(storage, 'schemas/x.json')).kind).toBe('edit');
    expect(await storage.inner.readText(MANIFEST)).toBe(theirs);
  });

  it.each(['save', 'rename'])(
    'a %s whose file changes again during the repeat: io on project.json, one repeat, no file removed',
    async (operation) => {
      const { storage, project, schemaX, move } = await two();
      const own = await textOf(storage, 'schemas/x.json');
      let theirs = '';

      during(storage, { op: 'readText', file: 'project.json', at: [2, 4] }, async (call) => {
        if (call === 2) {
          await move();
        } else {
          await put(storage, 'schemas/other.json', own);
          await point(storage, schemaX.id, 'schemas/other.json');
        }

        theirs = await storage.inner.readText(MANIFEST);
      });

      const place = { adapter: storage, project };

      const result =
        operation === 'save'
          ? await saveSchema(place, { ...schemaX, kind: 'edit' }, clockAt(FOURTH_DAY))
          : await renameSchema(place, { schemaId: schemaX.id, name: 'New' }, clockAt(FOURTH_DAY));

      expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });
      expect(await storage.inner.readText(MANIFEST)).toBe(theirs);
      expect(
        storage.log.filter((call) => call.op === 'readText' && call.path === MANIFEST),
      ).toHaveLength(4);
      expect(storage.log.filter((call) => call.op === 'remove')).toEqual([]);
      expect(await files(storage)).toContain('moved.json');
    },
  );

  it('a path corrected in case only: the file of X is not removed', async () => {
    const { storage, project, schemaX } = await two();

    around(storage, { when: 'before the write', file: 'schemas/x.json' }, () =>
      point(storage, schemaX.id, 'schemas/X.json'),
    );

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect((await entries(storage))[0]!.file).toBe('schemas/X.json');
    expect(await files(storage)).toContain('X.json');
    expect((await schemaAt(storage, 'schemas/X.json')).kind).toBe('edit');
    expect(storage.log.filter((call) => call.op === 'remove')).toEqual([]);
  });

  type Two = Awaited<ReturnType<typeof two>>;
  const SCHEMA_Q_TEXT = JSON.stringify({
    ...emptySchema({ id: 'sch_q', name: 'Q', kind: 'architecture' }),
  });

  /** `x.json` goes to Q, X is moved; or X and Z trade their files. */
  const TAKEN: [string, (stage: Two) => Promise<void>][] = [
    [
      'given to another schema',
      async ({ storage, move }) => {
        await move();
        await put(storage, 'schemas/x.json', SCHEMA_Q_TEXT);
        await putEntries(storage, [
          ...(await entries(storage)),
          { id: 'sch_q', file: 'schemas/x.json', name: 'Q' },
        ]);
      },
    ],
    [
      'swapped with that of Z',
      async ({ storage, schemaX, schemaZ }) => {
        const mine = await textOf(storage, 'schemas/x.json');

        await put(storage, 'schemas/x.json', await textOf(storage, 'schemas/z.json'));
        await put(storage, 'schemas/z.json', mine);
        await point(storage, schemaX.id, 'schemas/z.json');
        await point(storage, schemaZ.id, 'schemas/x.json');
      },
    ],
  ];

  it.each(TAKEN)(
    'a rename, its path %s after the write: that file as it was (FR-21)',
    async (_, act) => {
      const fixture = await two();
      const { storage, project, schemaX } = fixture;
      let theirs = '';

      around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
        await act(fixture);
        theirs = await textOf(storage, 'schemas/x.json');
      });

      unwrap(
        await renameSchema(
          { adapter: storage, project },
          { schemaId: schemaX.id, name: 'New' },
          clockAt(FOURTH_DAY),
        ),
      );

      expect(await storage.inner.exists(`${DIR}/schemas/x.json`)).toBe(true);
      expect(await textOf(storage, 'schemas/x.json')).toBe(theirs);
    },
  );

  it.each<[string, string | null]>([
    ['is of another schema', SCHEMA_Q_TEXT],
    ['has no id', '{}'],
    ['is not JSON', 'half'],
    ['is gone', null],
  ])(
    'a rename refused by the write of project.json, the file %s by then: left so (FR-21)',
    async (_, there) => {
      const { storage, project, schemaX } = await two();

      storage.failOn('writeText', { match: MANIFEST });

      around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
        if (there === null) {
          await storage.inner.remove(`${DIR}/schemas/x.json`);
        } else {
          await put(storage, 'schemas/x.json', there);
        }
      });

      const result = await renameSchema(
        { adapter: storage, project },
        { schemaId: schemaX.id, name: 'New' },
        clockAt(FOURTH_DAY),
      );

      expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });

      if (there === null) {
        expect(await files(storage)).toEqual(['z.json']);
      } else {
        expect(await textOf(storage, 'schemas/x.json')).toBe(there);
      }
    },
  );

  it('a rename refused, its file cannot be read by then: not written over (FR-21)', async () => {
    const { storage, project, schemaX } = await two();
    const path = `${DIR}/schemas/x.json`;

    storage.failOn('writeText', { match: MANIFEST });

    around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
      storage.failOn('readBytes', { match: path });
    });

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });
    expect(storage.log.filter((call) => call.op === 'writeBytes')).toEqual([]);
    expect((await schemaAt(storage, 'schemas/x.json')).name).toBe('New');
  });

  /** Another window deletes X: its entry, then its files. */
  const drop = async ({ storage, schemaX }: Two): Promise<void> => {
    await putEntries(
      storage,
      (await entries(storage)).filter((listedEntry) => listedEntry.id !== schemaX.id),
    );

    const isPresent = await storage.inner.exists(`${DIR}/schemas/x.json`);

    if (isPresent) {
      await storage.inner.remove(`${DIR}/schemas/x.json`);
    }
  };

  const manifestReads = (storage: Storage): number =>
    storage.log.filter((call) => call.op === 'readText' && call.path === MANIFEST).length;

  it.each(WHEN)('a save, X deleted %s: back with its file and the edit (FR-19)', async (when) => {
    const fixture = await two();
    const { storage, project, schemaX } = fixture;

    around(storage, { when, file: 'schemas/x.json' }, () => drop(fixture));

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect((await entries(storage)).map((listedEntry) => listedEntry.file)).toEqual([
      'schemas/z.json',
      'schemas/x.json',
    ]);
    expect(saved.manifest.schemas.map((listedEntry) => listedEntry.id)).toContain(schemaX.id);
    expect((await schemaAt(storage, 'schemas/x.json')).kind).toBe('edit');
  });

  it('a rename, X deleted after the write: not_found, neither an entry nor a file (FR-19)', async () => {
    const fixture = await two();
    const { storage, project, schemaX, schemaZ } = fixture;

    around(storage, { when: 'after the write', file: 'schemas/x.json' }, () => drop(fixture));

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect((await entries(storage)).map((listedEntry) => listedEntry.id)).toEqual([schemaZ.id]);
    expect(await files(storage)).toEqual(['z.json']);
  });

  it('X deleted again during the repeat: io on project.json, one repeat (FR-19)', async () => {
    const fixture = await two();
    const { storage, project, schemaX } = fixture;
    const all = await entries(storage);

    during(storage, { op: 'readText', file: 'project.json', at: [2, 3, 4] }, async (call) => {
      if (call === 3) {
        await putEntries(storage, all);
      } else {
        await drop(fixture);
      }
    });

    const result = await saveSchema(
      { adapter: storage, project },
      { ...schemaX, kind: 'edit' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });
    expect(manifestReads(storage)).toBe(4);
    expect((await entries(storage)).map((listedEntry) => listedEntry.id)).not.toContain(schemaX.id);
  });

  /** Another writer drops the entry of X alone; its files stay. */
  const forget = async ({ storage, schemaX }: Two): Promise<void> => {
    await putEntries(
      storage,
      (await entries(storage)).filter((listedEntry) => listedEntry.id !== schemaX.id),
    );
  };

  it.each(['save', 'rename'])(
    'a %s, the entry lost after the write, the file there: it comes back, one pass (FR-19)',
    async (operation) => {
      const fixture = await two();
      const { storage, project, schemaX } = fixture;

      around(storage, { when: 'after the write', file: 'schemas/x.json' }, () => forget(fixture));

      const place = { adapter: storage, project };

      unwrap(
        operation === 'save'
          ? await saveSchema(place, { ...schemaX, kind: 'edit' }, clockAt(FOURTH_DAY))
          : await renameSchema(place, { schemaId: schemaX.id, name: 'New' }, clockAt(FOURTH_DAY)),
      );

      expect((await entries(storage)).map((listedEntry) => listedEntry.file)).toEqual([
        'schemas/z.json',
        'schemas/x.json',
      ]);
      expect(await schemaAt(storage, 'schemas/x.json')).toMatchObject(
        operation === 'save' ? { kind: 'edit' } : { name: 'New' },
      );
      expect(manifestReads(storage)).toBe(2);
    },
  );

  it.each(['save', 'rename'])(
    'a %s, the entry lost and its file of another by then: that file as it was (FR-19)',
    async (operation) => {
      const fixture = await two();
      const { storage, project, schemaX, schemaZ } = fixture;

      around(storage, { when: 'after the write', file: 'schemas/x.json' }, async () => {
        await forget(fixture);
        await put(storage, 'schemas/x.json', SCHEMA_Q_TEXT);
      });

      const place = { adapter: storage, project };

      const result =
        operation === 'save'
          ? await saveSchema(place, { ...schemaX, kind: 'edit' }, clockAt(FOURTH_DAY))
          : await renameSchema(place, { schemaId: schemaX.id, name: 'New' }, clockAt(FOURTH_DAY));

      expect(await textOf(storage, 'schemas/x.json')).toBe(SCHEMA_Q_TEXT);

      if (operation === 'save') {
        unwrap(result);
        expect(
          (await entries(storage)).map((listedEntry) => [listedEntry.id, listedEntry.file]),
        ).toEqual([
          [schemaZ.id, 'schemas/z.json'],
          [schemaX.id, 'schemas/x-2.json'],
        ]);
        expect((await schemaAt(storage, 'schemas/x-2.json')).kind).toBe('edit');
      } else {
        expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
        expect((await entries(storage)).map((listedEntry) => listedEntry.id)).toEqual([schemaZ.id]);
      }
    },
  );

  it('a rename refused, the file is of X in a newer format by then: not put back (FR-21)', async () => {
    const { storage, project, schemaX } = await two();
    const newer = JSON.stringify({ ...schemaX, formatVersion: 99 });

    storage.failOn('writeText', { match: MANIFEST });
    around(storage, { when: 'after the write', file: 'schemas/x.json' }, () =>
      put(storage, 'schemas/x.json', newer),
    );

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schemaX.id, name: 'New' },
      clockAt(FOURTH_DAY),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: MANIFEST } });
    expect(await textOf(storage, 'schemas/x.json')).toBe(newer);
  });

  it('an entry gone before the first read: no repeat, two reads of project.json (FR-7)', async () => {
    const fixture = await two();
    const { storage, project, schemaX } = fixture;

    await drop(fixture);
    storage.log.length = 0;

    unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schemaX, kind: 'edit' },
        clockAt(FOURTH_DAY),
      ),
    );

    expect(manifestReads(storage)).toBe(2);
    expect((await entries(storage)).map((listedEntry) => listedEntry.id)).toContain(schemaX.id);
  });

  describe('the contracts file of X is the schema file of another (FR-7, FR-8)', () => {
    /** Q holds `schemas/x.contracts.json` as its schema file; the entry of X was rolled back. */
    async function rolledBack() {
      const made = await two();
      const { storage, schemaX } = made;
      const theirs = JSON.stringify({ ...schemaX, id: 'sch_q', name: 'Q' });

      await put(storage, 'schemas/x.contracts.json', theirs);
      const listedEntry = { id: 'sch_q', file: 'schemas/x.contracts.json', name: 'Q' };
      const rest = (await entries(storage)).filter((listedEntry) => listedEntry.id !== schemaX.id);

      await putEntries(storage, [...rest, listedEntry]);

      return { ...made, theirs };
    }

    it.each(['a save of Z', 'a save of X', 'a rename of X'])(
      '%s brings X back to its own file',
      async (operation) => {
        const { storage, project, schemaX, schemaZ, theirs } = await rolledBack();

        const run = () => {
          if (operation === 'a save of Z') {
            return saveSchema({ adapter: storage, project }, schemaZ, clockAt(FOURTH_DAY));
          }

          if (operation === 'a save of X') {
            return saveSchema({ adapter: storage, project }, schemaX, clockAt(FOURTH_DAY));
          }

          return renameSchema(
            { adapter: storage, project },
            { schemaId: schemaX.id, name: 'New' },
            clockAt(FOURTH_DAY),
          );
        };

        const result = await run();

        expect(result).toMatchObject({ ok: true });
        expect(
          (await entries(storage)).find((listedEntry) => listedEntry.id === schemaX.id)?.file,
        ).toBe('schemas/x.json');
        expect(await files(storage)).toEqual(['x.contracts.json', 'x.json', 'z.json']);
        expect(await textOf(storage, 'schemas/x.contracts.json')).toBe(theirs);
        expect(
          (await entries(storage)).find((listedEntry) => listedEntry.id === 'sch_q')!.file,
        ).toBe('schemas/x.contracts.json');
      },
    );

    it('X without a file takes a free name: in a save of it and in the list of the window', async () => {
      const { storage, project, schemaX, schemaZ } = await rolledBack();

      await storage.inner.remove(`${DIR}/schemas/x.json`);

      const other = unwrap(
        await saveSchema({ adapter: storage, project }, schemaZ, clockAt(FOURTH_DAY)),
      );

      expect((await entries(storage)).map((listedEntry) => listedEntry.id)).toEqual([
        schemaZ.id,
        'sch_q',
      ]);
      expect(
        other.manifest.schemas.find((listedEntry) => listedEntry.id === schemaX.id)!.file,
      ).toBe('schemas/x-2.json');
      const saved = unwrap(
        await saveSchema({ adapter: storage, project }, schemaX, clockAt(FOURTH_DAY)),
      );

      expect(
        saved.manifest.schemas.find((listedEntry) => listedEntry.id === schemaX.id)!.file,
      ).toBe('schemas/x-2.json');
    });
  });
});

describe('the id inside the schema file, with the entry whole (SSD-829)', () => {
  const MANIFEST = '/projects/chat-app/project.json';

  async function createWorld() {
    const { storage, project: empty } = await setup(createScriptedStorage());
    const { project, schema } = unwrap(
      await createSchema({ adapter: storage, project: empty }, 'Orders', clockAt(SECOND_DAY)),
    );
    const path = `/projects/chat-app/${project.manifest.schemas[0]!.file}`;
    const save = () =>
      saveSchema({ adapter: storage, project }, { ...schema, name: 'Edited' }, clockAt(THIRD_DAY));
    const files = async () => {
      const paths = (await names(storage, '/projects/chat-app/schemas')).map(
        (name) => `/projects/chat-app/schemas/${name}`,
      );

      const isManifestPresent = await storage.exists(MANIFEST);

      if (isManifestPresent) {
        paths.push(MANIFEST);
      }

      return Promise.all(
        paths.map(async (filePath) => [filePath, await storage.readText(filePath)]),
      );
    };

    const holding = (patch: object) =>
      storage.writeText(path, JSON.stringify({ ...schema, ...patch }));

    return { storage, project, schema, path, save, files, holding };
  }

  it.each([
    ['another schema', (id: string) => ({ id: `${id}x` }), 'schema_mismatch'],
    ['the id in another case', (id: string) => ({ id: id.toUpperCase() }), 'schema_mismatch'],
    [
      'another schema of a newer format',
      () => ({ id: 'sch_other', formatVersion: 2 }),
      'schema_mismatch',
    ],
    ['this schema in a newer format', () => ({ formatVersion: 2 }), 'newer_version'],
  ])('the file holds %s: the save is refused, nothing is written', async (_, patch, code) => {
    for (const manifest of ['whole', 'absent']) {
      const world = await createWorld();

      await world.holding(patch(world.schema.id));

      if (manifest === 'absent') {
        await world.storage.remove(MANIFEST);
      }

      const before = await world.files();

      expect(await world.save(), manifest).toMatchObject({
        ok: false,
        error: { code, path: world.path },
      });
      expect(await world.files(), manifest).toEqual(before);
    }
  });

  it('a file that cannot be read: io, nothing is written', async () => {
    const world = await createWorld();
    const before = await world.files();

    world.storage.failOn('readBytes', { match: (filePath) => filePath === world.path });
    expect(await world.save()).toMatchObject({
      ok: false,
      error: { code: 'io', path: world.path },
    });
    expect(await world.files()).toEqual(before);
  });

  it.each(['not JSON', '{}', '{"id":""}', '{"id":1}', '{"id":"a\uFFFD"}', null])(
    'a file that does not tell its owner (%s) is written',
    async (content) => {
      const world = await createWorld();

      if (content === null) {
        await world.storage.remove(world.path);
      } else {
        await world.storage.writeText(world.path, content);
      }

      unwrap(await world.save());
      expect(unwrap(await loadSchema(world.storage, world.project, world.schema.id)).name).toBe(
        'Edited',
      );
    },
  );

  it('one read of the schema file and two of project.json', async () => {
    const world = await createWorld();

    world.storage.log.length = 0;
    unwrap(await world.save());
    expect(world.storage.log).toEqual([
      { op: 'readText', path: MANIFEST },
      { op: 'readBytes', path: world.path },
      { op: 'writeText', path: world.path },
      { op: 'readText', path: MANIFEST },
      { op: 'writeText', path: MANIFEST },
    ]);
  });

  it('a rename of a schema whose file holds another is refused, nothing is written', async () => {
    const world = await createWorld();

    await world.holding({ id: 'sch_other' });
    const before = await world.files();

    expect(
      await renameSchema(
        { adapter: world.storage, project: world.project },
        { schemaId: world.schema.id, name: 'New' },
        clockAt(THIRD_DAY),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'schema_mismatch', path: world.path, schemaId: 'sch_other' },
    });
    expect(await world.files()).toEqual(before);
  });

  it.each([
    ['another', { id: 'sch_other', schemaId: 'sch_other', removed: false }],
    ['unknown', { id: '', schemaId: 'no-id', removed: false }],
    ['of the deleted schema', { id: null, schemaId: null, removed: true }],
  ])(
    'deletion of a schema whose entry is gone: files that are %s',
    async (_, { id, schemaId, removed }) => {
      const world = await createWorld();
      const contractsPath = world.path.replace(/json$/, 'contracts.json');

      await world.holding({ id: id ?? world.schema.id });
      await world.storage.writeText(
        contractsPath,
        schemaId === 'no-id' ? '{}' : JSON.stringify({ schemaId: schemaId ?? world.schema.id }),
      );
      const raw = JSON.parse(await world.storage.readText(MANIFEST)) as object;

      await world.storage.writeText(MANIFEST, JSON.stringify({ ...raw, schemas: [] }));

      unwrap(
        await deleteSchema(
          { adapter: world.storage, project: world.project },
          world.schema.id,
          clockAt(THIRD_DAY),
        ),
      );
      expect(await world.storage.exists(world.path)).toBe(!removed);
      expect(await world.storage.exists(contractsPath)).toBe(!removed);
    },
  );
});

interface CallPoint {
  op: 'readText' | 'writeText';
  file: string;
  number: number;
}

// `isSchemaWritten` is said exactly when this save wrote a file of the schema and then failed.
describe('saveSchema tells whether the schema file was written before it failed (SSD-828)', () => {
  const DIR = '/projects/chat-app';
  const MANIFEST = `${DIR}/project.json`;

  type Storage = ScriptedStorage<MemoryStorage>;
  interface Entry {
    id: string;
    file: string;
    name: string;
  }

  async function createWorld() {
    const { storage, project } = await setup(createScriptedStorage());
    const made = unwrap(
      await createSchema({ adapter: storage, project }, 'x', clockAt(SECOND_DAY)),
    );
    const path = `${DIR}/schemas/x.json`;
    const edited: SchemaFile = { ...made.schema, name: 'Edited' };

    return {
      storage,
      project: made.project,
      id: made.schema.id,
      path,
      before: await storage.readText(path),
      save: () =>
        saveSchema({ adapter: storage, project: made.project }, edited, clockAt(THIRD_DAY)),
    };
  }

  const textOf = (storage: Storage, file: string): Promise<string> =>
    storage.inner.readText(`${DIR}/${file}`);
  const rewrite = async (storage: Storage, patch: (schemas: Entry[]) => Entry[]): Promise<void> => {
    const raw = JSON.parse(await storage.inner.readText(MANIFEST)) as { schemas: Entry[] };

    await storage.inner.writeText(
      MANIFEST,
      JSON.stringify({ ...raw, schemas: patch(raw.schemas) }),
    );
  };

  /** Runs `act` right before the call number `number` of `op` on `file` (of the project folder). */
  const before = (
    storage: Storage,
    { op, file, number }: CallPoint,
    act: () => Promise<void>,
  ): void => {
    const real = storage[op].bind(storage) as (path: string, text?: string) => Promise<unknown>;
    let calls = 0;

    storage[op] = (async (path: string, text?: string) => {
      if (path === `${DIR}/${file}` && ++calls === number) {
        await act();
      }

      return real(path, text);
    }) as never;
  };

  it('the write of project.json fails: io with the flag, the file is new', async () => {
    const world = await createWorld();

    world.storage.failOn('writeText', { match: isManifestPath });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: MANIFEST, storageCode: 'io', isSchemaWritten: true },
    });
    expect(await world.storage.readText(world.path)).toContain('Edited');
  });

  it.each([
    ['newer', JSON.stringify({ formatVersion: 99, schemas: [] }), 'newer_version'],
    ['broken', '{not json', 'corrupt'],
  ])(
    'project.json turns %s after the schema file is written: the flag, the file is new',
    async (_, text, reason) => {
      const world = await createWorld();

      before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, () =>
        world.storage.inner.writeText(MANIFEST, text),
      );

      const result = await world.save();

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'manifest_unreadable', reason, isSchemaWritten: true },
      });
      expect(result).not.toHaveProperty('error.schemaMoved');
      expect(await world.storage.readText(world.path)).toContain('Edited');
    },
  );

  it.each([
    ['the schema file cannot be written', 'writeText'],
    ['the schema file cannot be read', 'readBytes'],
  ] as const)('%s: no flag, the file is as it was', async (_, op) => {
    const world = await createWorld();

    world.storage.failOn(op, { match: (path) => path === world.path });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: world.path, storageCode: 'io' },
    });
    expect(await world.storage.readText(world.path)).toBe(world.before);
  });

  /** `project.json` moves the schema to `schemas/y.json` between the two reads of the first run. */
  async function movedToY() {
    const world = await createWorld();

    await world.storage.inner.writeText(`${DIR}/schemas/y.json`, world.before);
    before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, () =>
      rewrite(world.storage, (schemas) =>
        schemas.map((listedEntry) => ({ ...listedEntry, file: 'schemas/y.json' })),
      ),
    );

    return world;
  }

  it('the repeat into the other file fails only on project.json: the flag', async () => {
    const world = await movedToY();

    world.storage.failOn('writeText', { match: isManifestPath });

    const result = await world.save();

    expect(result).toMatchObject({ ok: false, error: { code: 'io', isSchemaWritten: true } });
    expect(result).not.toHaveProperty('error.schemaMoved');
    expect(await textOf(world.storage, 'schemas/y.json')).toContain('Edited');
  });

  it('the repeat fails to write the other file: the flag, the first run wrote one', async () => {
    const world = await movedToY();

    world.storage.failOn('writeText', { match: `${DIR}/schemas/y.json` });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'io',
        path: `${DIR}/schemas/y.json`,
        storageCode: 'io',
        isSchemaWritten: true,
        hasSchemaMoved: true,
      },
    });
    expect(await textOf(world.storage, 'schemas/y.json')).toBe(world.before);
  });

  it('project.json names a third file by the end of the repeat: the flag, that file is not written', async () => {
    const world = await movedToY();

    await world.storage.inner.writeText(`${DIR}/schemas/z.json`, world.before);
    before(world.storage, { op: 'readText', file: 'project.json', number: 4 }, () =>
      rewrite(world.storage, (schemas) =>
        schemas.map((listedEntry) => ({ ...listedEntry, file: 'schemas/z.json' })),
      ),
    );

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: MANIFEST, isSchemaWritten: true, hasSchemaMoved: true },
    });
    expect(await textOf(world.storage, 'schemas/z.json')).toBe(world.before);
  });

  /** Between the two reads another writer deletes the schema and gives its path to another one. */
  async function taken() {
    const world = await createWorld();

    before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, () =>
      rewrite(world.storage, (schemas) =>
        schemas.map((listedEntry) => ({ ...listedEntry, id: 'sch_other' })),
      ),
    );

    return world;
  }

  it('its path is given away and the free name is written, then project.json fails: the flag', async () => {
    const world = await taken();

    world.storage.failOn('writeText', { match: isManifestPath });

    const result = await world.save();

    expect(result).toMatchObject({ ok: false, error: { code: 'io', isSchemaWritten: true } });
    expect(result).not.toHaveProperty('error.schemaMoved');
    expect(await textOf(world.storage, 'schemas/x-2.json')).toContain('Edited');
  });

  it('its path is given away and the free name cannot be written: the flag', async () => {
    const world = await taken();

    world.storage.failOn('writeText', { match: `${DIR}/schemas/x-2.json` });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'io',
        path: `${DIR}/schemas/x-2.json`,
        storageCode: 'io',
        isSchemaWritten: true,
        isSchemaLost: true,
        // The loss is named apart from that of the file alone
        gone: [world.id],
      },
    });
  });

  const MOVED = `${DIR}/schemas/moved.json`;

  it.each<[string, (storage: Storage) => void, object]>([
    [
      'moved.json cannot be written',
      (storage) => storage.failOn('writeText', { match: MOVED }),
      { code: 'io', path: MOVED },
    ],
    [
      'moved.json cannot be read',
      (storage) => storage.failOn('readBytes', { match: MOVED }),
      { code: 'io', path: MOVED },
    ],
    [
      'project.json turns newer',
      (storage) =>
        before(storage, { op: 'readText', file: 'project.json', number: 3 }, () =>
          storage.inner.writeText(MANIFEST, JSON.stringify({ formatVersion: 99, schemas: [] })),
        ),
      { code: 'manifest_unreadable', reason: 'newer_version' },
    ],
  ])(
    'another program moves the written file and the repeat is refused, %s: the flag',
    async (_, breakRepeat, error) => {
      const world = await createWorld();

      before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, async () => {
        await world.storage.inner.writeText(MOVED, await world.storage.inner.readText(world.path));
        await world.storage.inner.remove(world.path);
        await rewrite(world.storage, (schemas) =>
          schemas.map((listedEntry) => ({ ...listedEntry, file: 'schemas/moved.json' })),
        );
      });

      breakRepeat(world.storage);

      const result = await world.save();

      expect(result).toMatchObject({
        ok: false,
        error: { ...error, isSchemaWritten: true, hasSchemaMoved: true },
      });
      expect(await textOf(world.storage, 'schemas/moved.json')).toContain('Edited');
    },
  );

  it('the repeat writes the moved file, then project.json fails: no schemaMoved', async () => {
    const world = await createWorld();

    before(world.storage, { op: 'readText', file: 'project.json', number: 2 }, async () => {
      await world.storage.inner.writeText(MOVED, await world.storage.inner.readText(world.path));
      await world.storage.inner.remove(world.path);
      await rewrite(world.storage, (schemas) =>
        schemas.map((listedEntry) => ({ ...listedEntry, file: 'schemas/moved.json' })),
      );
    });

    world.storage.failOn('writeText', { match: isManifestPath });

    const result = await world.save();

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: MANIFEST, storageCode: 'io', isSchemaWritten: true },
    });
    expect(await textOf(world.storage, 'schemas/moved.json')).toContain('Edited');
  });
});

/**
 * A disk whose text write goes through a temporary file next to the target, as the desktop command does: the write
 * fails when its temporary file is gone by the time of the rename. `park` stops the next write in between.
 */
class TempFileStorage extends MemoryStorage {
  private parked: Promise<void> | null = null;

  park(): () => void {
    let release = () => {};

    this.parked = new Promise<void>((resolve) => {
      release = resolve;
    });

    return release;
  }

  override async writeText(path: string, text: string): Promise<void> {
    const cut = path.lastIndexOf('/') + 1;
    const temp = `${path.slice(0, cut)}.${path.slice(cut)}.k1a.tmp`;

    await super.writeText(temp, text);
    const parked = this.parked;

    this.parked = null;
    await parked;
    await super.remove(temp);
    await super.writeText(path, text);
  }
}

describe('the cleanup at open and a write of the project started after the open (SSD-805)', () => {
  it.each([
    ['the read of project.json', 'readText', '/projects/chat-app/project.json'],
    ['the listing of the project folder', 'list', '/projects/chat-app'],
  ] as const)(
    'an open parked on %s removes no temporary file of that write',
    async (_at, op, held) => {
      const disk = new TempFileStorage();
      const storage = new ScriptedStorage(disk);
      const { project } = await setup(storage);
      const created = unwrap(
        await createSchema({ adapter: storage, project }, 'X', clockAt(SECOND_DAY)),
      );

      const parked = storage.hold(op, (path) => path === held);
      const opening = openProject(storage, project.dir);

      await parked.reached;
      const finishWrite = disk.park();
      const renaming = renameSchema(
        { adapter: storage, project: created.project },
        { schemaId: created.schema.id, name: 'Y' },
        clockAt(THIRD_DAY),
      );

      await new Promise((resolve) => setTimeout(resolve, 0));
      parked.release();
      await new Promise((resolve) => setTimeout(resolve, 0));
      finishWrite();

      await expect(renaming).resolves.toMatchObject({ ok: true });
      await expect(opening).resolves.toMatchObject({ ok: true });
      expect(storage.log.filter((call) => call.op === 'remove')).toEqual([]);
      const reopened = unwrap(await openProject(storage, project.dir));

      expect(reopened.manifest.schemas.map((entry) => entry.name)).toEqual(['Y']);
    },
  );
});
