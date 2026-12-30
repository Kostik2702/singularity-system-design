import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { FIRST_DAY, SECOND_DAY, clockAt } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import { createProject, createSchema, listProjects, openProject } from './index';
import { ROOT, setup, names } from './testing/project-room';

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
