import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '../../model';
import { MemoryStorage } from '../adapters/memory/memory-storage';
import type { StorageAdapter } from '../adapter';
import { StorageError } from '../errors';
import { ScriptedStorage } from '../testing/scripted-storage';
import { unwrap } from '../testing/results';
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
import type { Project } from './index';

const ROOT = '/projects';
const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-02T03:04:05.000Z';
const T2 = '2026-01-03T06:07:08.000Z';
const T3 = '2026-01-04T09:10:11.000Z';
const at = (iso: string): { now: () => Date } => ({ now: () => new Date(iso) });

/** Memory storage whose writes, removals and listings the test can make fail, to prove the order of operations on disk. */
const scripted = (): ScriptedStorage<MemoryStorage> => new ScriptedStorage(new MemoryStorage());

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

async function setup<S extends StorageAdapter>(
  storage: S,
): Promise<{ storage: S; project: Project }> {
  const project = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
  return { storage, project };
}

const names = async (storage: StorageAdapter, dir: string): Promise<string[]> =>
  (await storage.list(dir)).map((entry) => entry.name);

const isProject = (path: string): boolean => path.endsWith('/project.json');
const isSchemaFile = (path: string): boolean => path.includes('/schemas/');

describe('createProject', () => {
  it('creates the root, the project folder, schemas/ and project.json', async () => {
    const storage = new MemoryStorage();
    const result = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));

    expect(result.dir).toBe('/projects/chat-app');
    expect(result.manifest).toEqual({
      formatVersion: 1,
      id: expect.stringMatching(/^prj_[a-z0-9]{8}$/),
      name: 'Chat App',
      createdAt: T0,
      updatedAt: T0,
      schemas: [],
    });
    expect(await names(storage, ROOT)).toEqual(['chat-app']);
    expect(await names(storage, '/projects/chat-app')).toEqual(['project.json', 'schemas']);
    expect(unwrap(await openProject(storage, result.dir))).toEqual(result);
  });

  it('stores the trimmed name', async () => {
    const project = unwrap(await createProject(new MemoryStorage(), ROOT, '  Chat App \n', at(T0)));
    expect(project.manifest.name).toBe('Chat App');
  });

  it('a Cyrillic name gives a Latin folder', async () => {
    const storage = new MemoryStorage();
    const project = unwrap(await createProject(storage, ROOT, 'Чат-приложение', at(T0)));
    expect(project.dir).toBe('/projects/chat-prilozhenie');
    expect(project.manifest.name).toBe('Чат-приложение');
  });

  it('a name without usable characters gives the folder "project"', async () => {
    const project = unwrap(await createProject(new MemoryStorage(), ROOT, '日本語', at(T0)));
    expect(project.dir).toBe('/projects/project');
  });

  it('two projects with one name get different folders and different ids', async () => {
    const storage = new MemoryStorage();
    const first = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
    const second = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
    const third = unwrap(await createProject(storage, ROOT, 'chat app', at(T0)));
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
    const project = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
    expect(project.dir).toBe('/projects/chat-app-2');
  });

  it('a stranger file with the same name counts as taken', async () => {
    const storage = new MemoryStorage();
    await storage.mkdir(ROOT);
    await storage.writeText('/projects/chat-app', 'not a folder');
    const project = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
    expect(project.dir).toBe('/projects/chat-app-2');
    expect(await storage.readText('/projects/chat-app')).toBe('not a folder');
  });

  it.each([[''], ['   '], ['\t\n']])('refuses the name %j and writes nothing', async (name) => {
    const storage = new MemoryStorage();
    const result = await createProject(storage, ROOT, name);
    expect(result).toEqual({ ok: false, error: { code: 'invalid_name', path: ROOT } });
    expect(await storage.exists(ROOT)).toBe(false);
  });

  it('reports io when the root is a file', async () => {
    const storage = new MemoryStorage();
    await storage.writeText(ROOT, 'file');
    const result = await createProject(storage, ROOT, 'Chat App');
    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: ROOT, storageCode: 'already_exists' },
    });
  });

  it('a failure while writing project.json leaves a folder that listProjects ignores', async () => {
    const storage = scripted();
    storage.failOn('writeText', isProject, Infinity);
    const result = await createProject(storage, ROOT, 'Chat App');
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
      const storage = scripted();
      storage.failOn('writeText', isProject, Infinity);
      expect(await createProject(storage, ROOT, 'Chat App', at(T0))).toEqual(FAILED);
      expect(await names(storage, ROOT)).toEqual([]);

      storage.clearFailures();
      const retry = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
      expect(retry.dir).toBe('/projects/chat-app');
      expect(await names(storage, ROOT)).toEqual(['chat-app']);
    });

    it('keeps the other projects of the root', async () => {
      const storage = scripted();
      const first = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
      storage.failOn('writeText', isProject, Infinity);
      const failed = await createProject(storage, ROOT, 'Chat App', at(T0));
      expect(failed).toEqual({
        ok: false,
        error: { code: 'io', path: '/projects/chat-app-2/project.json', storageCode: 'io' },
      });
      expect(await names(storage, ROOT)).toEqual(['chat-app']);
      storage.clearFailures();
      expect(unwrap(await openProject(storage, first.dir))).toEqual(first);
    });

    it('returns the write error, not the error of the cleanup, when the folder cannot be removed', async () => {
      const storage = scripted();
      storage.failOn('writeText', isProject, Infinity);
      storage.failOn('removeEmptyDir', () => true, Infinity);
      expect(await createProject(storage, ROOT, 'Chat App', at(T0))).toEqual(FAILED);
      expect(await names(storage, '/projects/chat-app')).toEqual(['schemas']);
    });

    it.each(['notes.txt', 'project.json'])(
      'does not remove a folder in which another process put %s',
      async (stranger) => {
        const storage = scripted();
        const parked = storage.hold('mkdir', '/projects/chat-app/schemas');
        storage.failOn('writeText', isProject, Infinity);
        const creating = createProject(storage, ROOT, 'Chat App', at(T0));
        await parked.reached;
        await storage.inner.mkdir('/projects/chat-app');
        await storage.inner.writeText(`/projects/chat-app/${stranger}`, 'theirs');
        parked.release();
        // a project.json of the other process is not written over (SSD-710): the refusal replaces the scripted failure
        expect(await creating).toEqual(
          stranger === 'project.json'
            ? {
                ok: false,
                error: {
                  code: 'manifest_unreadable',
                  reason: 'corrupt',
                  path: '/projects/chat-app/project.json',
                },
              }
            : FAILED,
        );
        expect(await storage.readText(`/projects/chat-app/${stranger}`)).toBe('theirs');
      },
    );

    it('does not remove a folder in which our own schemas/ holds something', async () => {
      const storage = scripted();
      const parked = storage.hold('mkdir', '/projects/chat-app/schemas');
      storage.failOn('writeText', isProject, Infinity);
      const creating = createProject(storage, ROOT, 'Chat App', at(T0));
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
    const a = unwrap(await createProject(storage, ROOT, 'a', at(T1)));
    const c = unwrap(await createProject(storage, ROOT, 'c', at(T3)));
    const d = unwrap(await createProject(storage, ROOT, 'd', at(T2)));
    await storage.mkdir('/projects/b');
    await storage.writeText('/projects/b/project.json', 'not json at all');
    await storage.mkdir('/projects/0-newer');
    await storage.writeText('/projects/0-newer/project.json', '{ "formatVersion": 2 }');
    await storage.writeText('/projects/notes.txt', 'a stranger file');
    await storage.writeText('/projects/project.json', '{}'); // a file named like a manifest, in the root
    await storage.mkdir('/projects/empty-folder');
    await storage.mkdir('/projects/folder-with-stuff');
    await storage.writeText('/projects/folder-with-stuff/readme.md', 'hi');

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing).toEqual([
      { dir: '/projects/c', manifest: c.manifest },
      { dir: '/projects/d', manifest: d.manifest },
      { dir: '/projects/a', manifest: a.manifest },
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
    for (const name of ['c', 'a', 'b']) await createProject(storage, ROOT, name, at(T1));
    const listing = unwrap(await listProjects(storage, ROOT));
    expect(listing.map((entry) => entry.dir)).toEqual([
      '/projects/a',
      '/projects/b',
      '/projects/c',
    ]);
  });

  it('puts a project saved later above one created earlier, whatever the folder names', async () => {
    const storage = new MemoryStorage();
    const a = unwrap(await createProject(storage, ROOT, 'a', at(T0)));
    unwrap(await createProject(storage, ROOT, 'b', at(T1)));
    const created = unwrap(await createSchema(storage, a, 'Overview', at(T1)));
    const edited = { ...created.schema, nodes: [] } as SchemaFile;
    unwrap(await saveSchema(storage, created.project, edited, at(T2)));

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing.map((entry) => entry.dir)).toEqual(['/projects/a', '/projects/b']);
    expect((listing[0] as Project).manifest.updatedAt).toBe(T2);
  });

  it('lists the project with an unparsable updatedAt after the dated ones, before the broken ones', async () => {
    const storage = new MemoryStorage();
    unwrap(await createProject(storage, ROOT, 'dated', at(T0)));
    const odd = unwrap(await createProject(storage, ROOT, 'odd', at(T0)));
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
    const storage = scripted();
    storage.failOn('list', undefined, Infinity);
    expect(await listProjects(storage, ROOT)).toEqual({
      ok: false,
      error: { code: 'io', path: ROOT, storageCode: 'io' },
    });
  });

  it('does not throw when exists fails for one project: that entry has an error, the rest are listed', async () => {
    const storage = scripted();
    storage.failOn('exists', (path) => path === '/projects/b/project.json', Infinity);
    const a = unwrap(await createProject(storage, ROOT, 'a', at(T0)));
    unwrap(await createProject(storage, ROOT, 'b', at(T0)));
    const c = unwrap(await createProject(storage, ROOT, 'c', at(T1)));

    const result = await listProjects(storage, ROOT);

    expect(unwrap(result)).toEqual([
      { dir: '/projects/c', manifest: c.manifest },
      { dir: '/projects/a', manifest: a.manifest },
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
    expect(unwrap(await createProject(storage, ROOT, 'Con', at(T0))).dir).toBe('/projects/con-2');
    expect(unwrap(await createProject(storage, ROOT, 'console', at(T0))).dir).toBe(
      '/projects/console',
    );
  });

  it('a schema named NUL gets the file nul-2.json; console stays console.json', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const nul = unwrap(await createSchema(storage, project, 'NUL', at(T1)));
    const console_ = unwrap(await createSchema(storage, nul.project, 'console', at(T1)));
    expect(console_.project.manifest.schemas.map((entry) => entry.file)).toEqual([
      'schemas/nul-2.json',
      'schemas/console.json',
    ]);
    expect(nul.project.manifest.schemas[0]?.name).toBe('NUL');
  });
});

describe('createSchema', () => {
  it('adds schemas in creation order, with files named after the titles', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    deepFreeze(project);

    const first = unwrap(await createSchema(storage, project, 'System Overview', at(T1)));
    const second = unwrap(await createSchema(storage, first.project, 'Message exchange', at(T2)));

    expect(project.manifest.schemas).toEqual([]); // the input is not touched
    expect(second.project.dir).toBe('/projects/chat-app');
    expect(second.project.manifest).toEqual({
      ...project.manifest,
      updatedAt: T2,
      schemas: [
        {
          id: first.schema.id,
          file: 'schemas/system-overview.json',
          name: 'System Overview',
          updatedAt: T1,
        },
        {
          id: second.schema.id,
          file: 'schemas/message-exchange.json',
          name: 'Message exchange',
          updatedAt: T2,
        },
      ],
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
    const created = unwrap(await createSchema(storage, project, 'Обзор системы', at(T1)));
    expect(created.project.manifest.schemas[0]).toMatchObject({
      file: 'schemas/obzor-sistemy.json',
      name: 'Обзор системы',
    });
  });

  it('a title without usable characters gives the file "schema.json"', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, '???', at(T1)));
    expect(created.project.manifest.schemas[0]?.file).toBe('schemas/schema.json');
  });

  it('two schemas with one title get different files', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const first = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const second = unwrap(await createSchema(storage, first.project, 'Overview', at(T1)));
    expect(second.project.manifest.schemas.map((entry) => entry.file)).toEqual([
      'schemas/overview.json',
      'schemas/overview-2.json',
    ]);
  });

  it('a stranger file in schemas/ counts as taken, whatever its case', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    await storage.writeText('/projects/chat-app/schemas/Overview.JSON', 'stranger');
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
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
    const created = unwrap(await createSchema(storage, ghost, 'Ghost', at(T1)));
    expect(created.project.manifest.schemas[1]?.file).toBe('schemas/ghost-2.json');
  });

  it('recreates schemas/ when the folder was deleted', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    await storage.remove('/projects/chat-app/schemas');
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    expect(created.project.manifest.schemas[0]?.file).toBe('schemas/overview.json');
  });

  it.each([[''], ['  \t ']])('refuses the title %j and writes nothing', async (title) => {
    const { storage, project } = await setup(new MemoryStorage());
    const before = await storage.readText('/projects/chat-app/project.json');
    const result = await createSchema(storage, project, title, at(T1));
    expect(result).toEqual({
      ok: false,
      error: { code: 'invalid_name', path: '/projects/chat-app' },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([]);
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
  });

  it('writes the schema file first: when project.json fails, the file is there and the project is unchanged', async () => {
    const { storage, project } = await setup(scripted());
    storage.failOn('writeText', isProject, Infinity);

    const result = await createSchema(storage, project, 'Overview', at(T1));

    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: '/projects/chat-app/project.json', storageCode: 'io' },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['overview.json']);
    storage.clearFailures();
    expect(unwrap(await openProject(storage, project.dir))).toEqual(project);
  });

  it('when the schema file fails, project.json is not touched and no entry appears', async () => {
    const { storage, project } = await setup(scripted());
    storage.failOn('writeText', isSchemaFile, Infinity);
    const before = await storage.readText('/projects/chat-app/project.json');

    const result = await createSchema(storage, project, 'Overview', at(T1));

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([]);
  });
});

describe('renameSchema', () => {
  it('changes the name in the manifest and in the file, and keeps the file name', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const first = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    deepFreeze(first.project);

    const renamed = unwrap(
      await renameSchema(storage, first.project, first.schema.id, 'Обзор системы', at(T2)),
    );

    expect(renamed.manifest.schemas).toEqual([
      { id: first.schema.id, file: 'schemas/overview.json', name: 'Обзор системы', updatedAt: T2 },
    ]);
    expect(renamed.manifest.updatedAt).toBe(T2);
    expect(first.project.manifest.schemas[0]?.name).toBe('Overview');
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual(['overview.json']);
    const reopened = unwrap(await openProject(storage, project.dir));
    expect(reopened).toEqual(renamed);
    expect(unwrap(await loadSchema(storage, reopened, first.schema.id)).name).toBe('Обзор системы');
  });

  it('keeps nodes and unknown fields of the schema', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const edited = {
      ...created.schema,
      nodes: [{ id: 'n_a', type: 'service', name: 'API', futureField: 7 }],
      layout: { nodes: { n_a: { x: 1, y: 2 } }, edges: {} },
      extra: { keep: true },
    } as SchemaFile;
    const saved = unwrap(await saveSchema(storage, created.project, edited, at(T2)));

    const renamed = unwrap(await renameSchema(storage, saved, edited.id, 'New', at(T3)));

    expect(unwrap(await loadSchema(storage, renamed, edited.id))).toEqual({
      ...edited,
      name: 'New',
    });
  });

  it('refuses an unknown id and an empty name, writing nothing', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const before = await storage.readText('/projects/chat-app/project.json');

    expect(await renameSchema(storage, created.project, 'sch_nope', 'X', at(T2))).toEqual({
      ok: false,
      error: { code: 'schema_not_found', path: '/projects/chat-app', schemaId: 'sch_nope' },
    });
    expect(await renameSchema(storage, created.project, created.schema.id, '  ', at(T2))).toEqual({
      ok: false,
      error: { code: 'invalid_name', path: '/projects/chat-app' },
    });
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
  });

  it('reports not_found when the schema file is missing', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    await storage.remove('/projects/chat-app/schemas/overview.json');
    const result = await renameSchema(storage, created.project, created.schema.id, 'X', at(T2));
    expect(result).toEqual({
      ok: false,
      error: { code: 'not_found', path: '/projects/chat-app/schemas/overview.json' },
    });
  });

  it('reports corrupt when the schema file is broken, and leaves it alone', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    await storage.writeText('/projects/chat-app/schemas/overview.json', '{ broken');
    const result = await renameSchema(storage, created.project, created.schema.id, 'X', at(T2));
    expect(result).toMatchObject({ ok: false, error: { code: 'corrupt' } });
    expect(await storage.readText('/projects/chat-app/schemas/overview.json')).toBe('{ broken');
  });

  it('when project.json fails, the manifest on disk keeps the old name and every entry still has its file', async () => {
    const { storage, project } = await setup(scripted());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    storage.failOn('writeText', isProject, Infinity);

    const result = await renameSchema(storage, created.project, created.schema.id, 'New', at(T2));

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(unwrap(await openProject(storage, project.dir))).toEqual(created.project);
    expect(unwrap(await loadSchema(storage, created.project, created.schema.id)).id).toBe(
      created.schema.id,
    );
  });

  it('when project.json fails, the schema file goes back byte for byte, so both names stay the old one', async () => {
    const { storage, project } = await setup(scripted());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const file = '/projects/chat-app/schemas/overview.json';
    // Unknown field and odd formatting: only the raw text restores these.
    const raw = `{ "extra": [1,  2],\n${(await storage.readText(file)).trimStart().slice(1)}`;
    await storage.writeText(file, raw);
    const manifestBefore = await storage.readText('/projects/chat-app/project.json');
    storage.failOn('writeText', isProject, Infinity);

    const result = await renameSchema(storage, created.project, created.schema.id, 'New', at(T2));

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
    const { storage, project } = await setup(scripted());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const file = '/projects/chat-app/schemas/overview.json';
    const bytes = make(await storage.readBytes(file));
    await storage.writeBytes(file, new Uint8Array(bytes));
    storage.failOn('writeText', isProject, Infinity);
    const start = storage.log.length;

    const result = await renameSchema(storage, created.project, created.schema.id, 'New', at(T2));

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    expect([...(await storage.readBytes(file))]).toEqual(bytes);
    // the new name, then the old bytes back: the file was really replaced in between
    const writes = storage.log
      .slice(start)
      .filter(({ op, path }) => path === file && (op === 'writeText' || op === 'writeBytes'));
    expect(writes).toHaveLength(2);
  });

  it('when the rollback fails too, the original project.json error comes back and nothing throws', async () => {
    const { storage, project } = await setup(scripted());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    storage.failOn('writeText', isProject, Infinity);
    let rollbacks = 0;
    storage.writeBytes = async (path) => {
      if (isSchemaFile(path)) rollbacks += 1;
      throw new StorageError('io', 'injected rollback failure', { path });
    };

    const result = await renameSchema(storage, created.project, created.schema.id, 'New', at(T2));

    expect(rollbacks).toBe(1);
    expect(result).toEqual({
      ok: false,
      error: { code: 'io', path: '/projects/chat-app/project.json', storageCode: 'io' },
    });
  });
});

describe('deleteSchema', () => {
  async function twoSchemas<S extends StorageAdapter>(storage: S) {
    const { project } = await setup(storage);
    const first = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const second = unwrap(await createSchema(storage, first.project, 'Messages', at(T1)));
    return { storage, project: second.project, first: first.schema, second: second.schema };
  }

  it('removes the entry and the file, keeps the other schema', async () => {
    const { storage, project, first, second } = await twoSchemas(new MemoryStorage());
    deepFreeze(project);

    const next = unwrap(await deleteSchema(storage, project, first.id, at(T2)));

    expect(next.manifest.schemas).toEqual([
      { id: second.id, file: 'schemas/messages.json', name: 'Messages', updatedAt: T1 },
    ]);
    expect(next.manifest.updatedAt).toBe(T2);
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
    const result = await deleteSchema(storage, project, 'sch_nope', at(T2));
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
    const { storage, project, first } = await twoSchemas(scripted());
    storage.failOn('writeText', isProject, Infinity);

    const result = await deleteSchema(storage, project, first.id, at(T2));

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'messages.json',
      'overview.json',
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(project);
  });

  it('when removing the file fails, the project is already consistent; the stray file is not reused', async () => {
    const { storage, project, first, second } = await twoSchemas(scripted());
    storage.failOn('remove', undefined, Infinity);

    const next = unwrap(await deleteSchema(storage, project, first.id, at(T2)));

    expect(next.manifest.schemas).toEqual([
      { id: second.id, file: 'schemas/messages.json', name: 'Messages', updatedAt: T1 },
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(next);
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([
      'messages.json',
      'overview.json',
    ]);
    storage.clearFailures();
    const again = unwrap(await createSchema(storage, next, 'Overview', at(T3)));
    expect(again.project.manifest.schemas[1]?.file).toBe('schemas/overview-2.json');
  });

  it('works when the file is already gone', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());
    await storage.remove('/projects/chat-app/schemas/overview.json');
    const next = unwrap(await deleteSchema(storage, project, first.id, at(T2)));
    expect(next.manifest.schemas).toHaveLength(1);
  });
});

describe('loadSchema and saveSchema', () => {
  it('refuses a file whose id differs from its manifest entry, and leaves every file alone', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, 'Alpha', at(T1)));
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
      updatedAt: T1,
    });
    await storage.writeText(manifestPath, JSON.stringify(manifest));
    const reopened = unwrap(await openProject(storage, project.dir));
    const before = await storage.readText(original);
    const copyBefore = await storage.readText(copy);

    const result = await loadSchema(storage, reopened, 'sch_copy0001');

    expect(result).toEqual({ ok: false, error: { code: 'corrupt', path: copy } });
    expect(await storage.readText(original)).toBe(before);
    expect(await storage.readText(copy)).toBe(copyBefore);
    expect(unwrap(await loadSchema(storage, reopened, created.schema.id)).id).toBe(
      created.schema.id,
    );
  });

  it('saves a schema, sets updatedAt in project.json, and reads it back', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    deepFreeze(created.project);
    const edited: SchemaFile = {
      ...created.schema,
      nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
      layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
    };

    const saved = unwrap(await saveSchema(storage, created.project, edited, at(T2)));

    expect(saved.manifest).toEqual({
      ...created.project.manifest,
      updatedAt: T2,
      schemas: [{ id: edited.id, file: 'schemas/overview.json', name: 'Overview', updatedAt: T2 }],
    });
    expect(created.project.manifest.updatedAt).toBe(T1);
    const reopened = unwrap(await openProject(storage, project.dir));
    expect(reopened.manifest.updatedAt).toBe(T2);
    expect(unwrap(await loadSchema(storage, reopened, edited.id))).toEqual(edited);
  });

  it('a changed schema.name goes into project.json and the file; openProject returns it', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const second = unwrap(await createSchema(storage, created.project, 'Other', at(T1)));
    const edited: SchemaFile = { ...created.schema, name: 'Big picture' };

    const saved = unwrap(await saveSchema(storage, second.project, edited, at(T2)));

    expect(saved.manifest.schemas).toEqual([
      {
        id: created.schema.id,
        file: 'schemas/overview.json',
        name: 'Big picture',
        updatedAt: T2,
      },
      { id: second.schema.id, file: 'schemas/other.json', name: 'Other', updatedAt: T1 },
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

    const result = await saveSchema(storage, project, stranger, at(T2));

    expect(result).toEqual({
      ok: false,
      error: { code: 'schema_not_found', path: '/projects/chat-app', schemaId: 'sch_stranger' },
    });
    expect(await names(storage, '/projects/chat-app/schemas')).toEqual([]);
    expect(await storage.readText('/projects/chat-app/project.json')).toBe(before);
  });

  it('a failed write leaves the old file and the old updatedAt', async () => {
    const { storage, project } = await setup(scripted());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    storage.failOn('writeText', isSchemaFile, Infinity);

    const result = await saveSchema(
      storage,
      created.project,
      { ...created.schema, name: 'Changed' },
      at(T2),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    expect(unwrap(await openProject(storage, project.dir))).toEqual(created.project);
    expect(unwrap(await loadSchema(storage, created.project, created.schema.id))).toEqual(
      created.schema,
    );
  });

  it('when project.json fails, the schema file keeps the new data and the next save aligns the name', async () => {
    const { storage, project } = await setup(scripted());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const edited: SchemaFile = {
      ...created.schema,
      name: 'Big picture',
      nodes: [{ id: 'n_ui', type: 'client', name: 'Chat UI' }],
      layout: { nodes: { n_ui: { x: 72, y: 268 } }, edges: {} },
    };
    storage.failOn('writeText', isProject, Infinity);

    const result = await saveSchema(storage, created.project, edited, at(T2));

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });
    storage.clearFailures();
    const reopened = unwrap(await openProject(storage, project.dir));
    expect(reopened).toEqual(created.project);
    expect(unwrap(await loadSchema(storage, reopened, edited.id))).toEqual(edited);

    const healed = unwrap(await saveSchema(storage, reopened, edited, at(T3)));
    expect(healed.manifest.schemas[0]?.name).toBe('Big picture');
    expect(unwrap(await openProject(storage, project.dir))).toEqual(healed);
  });

  it('loadSchema: unknown id, missing file, broken file, newer file', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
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
          await saveSchema(storage, tainted, schema, at(T2)),
          await renameSchema(storage, tainted, 'sch_bad', 'New', at(T2)),
          await deleteSchema(storage, tainted, 'sch_bad', at(T2)),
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
    const storage = new MemoryStorage();
    const project = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
    const overview = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const messages = unwrap(
      await createSchema(storage, overview.project, 'Message exchange', at(T1)),
    );
    const renamed = unwrap(
      await renameSchema(storage, messages.project, messages.schema.id, 'Messages', at(T2)),
    );
    const final = unwrap(await deleteSchema(storage, renamed, overview.schema.id, at(T3)));

    const listing = unwrap(await listProjects(storage, ROOT));

    expect(listing).toHaveLength(1);
    expect(listing[0]).toEqual({ dir: '/projects/chat-app', manifest: final.manifest });
    expect(final.manifest.updatedAt).toBe(T3);
    expect(final.manifest.createdAt).toBe(T0);
    expect(final.manifest.schemas).toEqual([
      {
        id: messages.schema.id,
        file: 'schemas/message-exchange.json',
        name: 'Messages',
        updatedAt: T2,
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

  async function twoSchemas<S extends StorageAdapter>(storage: S) {
    const { project } = await setup(storage);
    const first = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    const second = unwrap(await createSchema(storage, first.project, 'Messages', at(T2)));
    return { storage, project: second.project, first: first.schema, second: second.schema };
  }

  it('createSchema writes updatedAt of the new entry, and the project date equals it', async () => {
    const { storage, project } = await setup(new MemoryStorage());
    const created = unwrap(await createSchema(storage, project, 'Overview', at(T1)));
    expect(created.project.manifest.schemas[0]?.updatedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(created.project.manifest.updatedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(await storage.readText(MANIFEST)).toContain('"updatedAt": "2026-01-02T03:04:05.000Z"\n');
  });

  it('saveSchema changes the date of its own schema only', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    const saved = unwrap(await saveSchema(storage, project, first, at(T3)));

    expect(saved.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-04T09:10:11.000Z',
      '2026-01-03T06:07:08.000Z',
    ]);
    expect(unwrap(await openProject(storage, project.dir))).toEqual(saved);
  });

  it('renameSchema changes the date of its own schema only', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    const renamed = unwrap(await renameSchema(storage, project, first.id, 'Big', at(T3)));

    expect(renamed.manifest.schemas.map((entry) => entry.updatedAt)).toEqual([
      '2026-01-04T09:10:11.000Z',
      '2026-01-03T06:07:08.000Z',
    ]);
  });

  it('deleteSchema leaves the dates of the other schemas alone', async () => {
    const { storage, project, first } = await twoSchemas(new MemoryStorage());

    const next = unwrap(await deleteSchema(storage, project, first.id, at(T3)));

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

    const saved = unwrap(await saveSchema(storage, opened, first, at(T3)));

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

    const saved = unwrap(await saveSchema(storage, opened, first, at(T3)));

    expect(saved.manifest.schemas[0]).toMatchObject({
      icon: 'x',
      updatedAt: '2026-01-04T09:10:11.000Z',
    });
  });

  it('when project.json cannot be written, renameSchema leaves the old dates on disk', async () => {
    const { storage, project, first } = await twoSchemas(scripted());
    const before = await storage.readText(MANIFEST);
    storage.failOn('writeText', isProject, Infinity);

    const result = await renameSchema(storage, project, first.id, 'Big', at(T3));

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
    const { storage, project, first } = await twoSchemas(scripted());
    const before = await storage.readText(MANIFEST);
    storage.failOn('writeText', isProject, Infinity);

    const result = await saveSchema(storage, project, { ...first, kind: 'changed' }, at(T3));

    expect(result.ok).toBe(false);
    storage.clearFailures();
    expect(await storage.readText(MANIFEST)).toBe(before);
    expect(unwrap(await loadSchema(storage, project, first.id)).kind).toBe('changed');
  });
});

describe('a project.json changed by another writer since this copy was read', () => {
  const MANIFEST = '/projects/chat-app/project.json';

  /** `stale` is writer B's copy: it knows One only. Writer A then adds Two on disk from the same copy. */
  async function writerAAddedTwo<S extends StorageAdapter>(storage: S) {
    const { project: empty } = await setup(storage);
    const one = unwrap(await createSchema(storage, empty, 'One', at(T1)));
    const stale = one.project;
    const two = unwrap(await createSchema(storage, stale, 'Two', at(T2)));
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

    const saved = unwrap(await saveSchema(storage, stale, { ...one, kind: 'changed' }, at(T3)));

    expect(ids(saved)).toEqual([one.id, two.id]);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id]);
    const reopened = unwrap(await openProject(storage, stale.dir));
    expect(reopened).toEqual(saved);
    expect(unwrap(await loadSchema(storage, reopened, two.id))).toEqual(two);
    expect(unwrap(await loadSchema(storage, reopened, one.id)).kind).toBe('changed');
    // the returned project is no longer a stale copy: the next save of the foreign schema works
    const next = unwrap(await saveSchema(storage, saved, { ...two, kind: 'again' }, at(T3)));
    expect(ids(next)).toEqual([one.id, two.id]);
  });

  it('renameSchema keeps the schema the other writer added', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());

    const renamed = unwrap(await renameSchema(storage, stale, one.id, 'Uno', at(T3)));

    expect(renamed.manifest.schemas.map((entry) => entry.name)).toEqual(['Uno', 'Two']);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id]);
    expect(unwrap(await loadSchema(storage, renamed, two.id))).toEqual(two);
  });

  it('createSchema keeps the schema the other writer added, ours first and theirs after', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());

    const made = unwrap(await createSchema(storage, stale, 'Two', at(T3)));

    expect(ids(made.project)).toEqual([one.id, made.schema.id, two.id]);
    expect(await onDiskIds(storage)).toEqual([one.id, made.schema.id, two.id]);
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

    const saved = unwrap(await saveSchema(storage, stale, { ...one, name: 'Named by B' }, at(T3)));

    expect(saved.manifest.schemas[0]).toMatchObject({ id: one.id, name: 'Named by B' });
    expect(saved.manifest.schemas[1]).toMatchObject({ id: two.id, icon: 'x' });
  });

  it('deleteSchema does not bring the deleted entry back (it is still on disk) and keeps the schema the other writer added', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());
    const x = unwrap(await createSchema(storage, stale, 'Gone', at(T2)));
    // writer B: knows One and Gone, not Two (A added Two before Gone was made)
    const b: Project = {
      dir: stale.dir,
      manifest: {
        ...x.project.manifest,
        schemas: x.project.manifest.schemas.filter((entry) => entry.id !== two.id),
      },
    };
    expect(ids(b)).toEqual([one.id, x.schema.id]);
    expect(await onDiskIds(storage)).toContain(x.schema.id);

    const next = unwrap(await deleteSchema(storage, b, x.schema.id, at(T3)));

    expect(ids(next)).toEqual([one.id, two.id]);
    expect(await onDiskIds(storage)).toEqual([one.id, two.id]);
    expect(unwrap(await loadSchema(storage, next, two.id))).toEqual(two);
  });

  it('an entry deleted by this writer earlier does not come back on a later write', async () => {
    const { storage, stale, one, two } = await writerAAddedTwo(new MemoryStorage());
    const afterDelete = unwrap(await deleteSchema(storage, stale, one.id, at(T3)));
    expect(ids(afterDelete)).toEqual([two.id]);

    const created = unwrap(await createSchema(storage, afterDelete, 'Three', at(T3)));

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

      const saved = await saveSchema(storage, stale, { ...one, kind: 'changed' }, at(T3));

      expect(saved).toEqual({
        ok: false,
        error: {
          code: 'manifest_unreadable',
          reason,
          path: MANIFEST,
          ...(reason === 'newer_version' ? {} : { schemaWritten: true }),
        },
      });
      expect(await storage.readText(MANIFEST)).toBe(text);
    },
  );

  it('a missing manifest is written as before', async () => {
    const { storage, stale, one } = await writerAAddedTwo(new MemoryStorage());
    await storage.remove(MANIFEST);

    const saved = unwrap(await saveSchema(storage, stale, { ...one, kind: 'changed' }, at(T3)));

    expect(ids(saved)).toEqual([one.id]);
    expect(await onDiskIds(storage)).toEqual([one.id]);
  });
});
