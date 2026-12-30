import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import { ScriptedStorage, createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import { createProject, createSchema, listProjects, openProject } from './index';

const ROOT = '/projects';
const DIR = '/projects/chat-app';

async function names(storage: StorageAdapter, dir: string): Promise<string[]> {
  return (await storage.list(dir)).map((entry) => entry.name);
}

/** `mkdir` of `<dir>/schemas` creates `<dir>` (the recursive part) and then fails: a partial `mkdir`. */
class PartialMkdir extends MemoryStorage {
  isArmed = true;
  override async mkdir(dir: string): Promise<void> {
    if (this.isArmed && dir.endsWith('/schemas')) {
      this.isArmed = false;
      await super.mkdir(dir.slice(0, -'/schemas'.length));

      throw new StorageError('io', `Injected partial mkdir: ${dir}`, { path: dir });
    }

    return super.mkdir(dir);
  }
}

/** `mkdir` of `<dir>/schemas` does its work and then reports a failure (e.g. a flush error after the create). */
class LateFailMkdir extends MemoryStorage {
  isArmed = true;
  override async mkdir(dir: string): Promise<void> {
    await super.mkdir(dir);

    if (this.isArmed && dir.endsWith('/schemas')) {
      this.isArmed = false;

      throw new StorageError('io', `Injected late mkdir failure: ${dir}`, { path: dir });
    }
  }
}

/**
 * Another process creates `<root>/chat-app` (empty) right after this call has listed the root: the folder is not
 * ours, whatever the code does next. With `hasLateMkdirFailure`, `mkdir` of `schemas/` also fails after its work.
 */
class FolderAppearsAfterListing extends ScriptedStorage<MemoryStorage> {
  private isArmed = true;
  constructor(private readonly hasLateMkdirFailure = false) {
    super(new MemoryStorage());
  }
  override async list(dir: string): ReturnType<StorageAdapter['list']> {
    const entries = await super.list(dir);

    if (this.isArmed && dir === ROOT) {
      this.isArmed = false;
      await this.inner.mkdir(DIR);
    }

    return entries;
  }
  override async mkdir(dir: string): Promise<void> {
    await super.mkdir(dir);

    if (this.hasLateMkdirFailure && dir.endsWith('/schemas')) {
      throw new StorageError('io', `Injected late mkdir failure: ${dir}`, { path: dir });
    }
  }
}

describe('createProject: failures that must not leave an orphan folder', () => {
  it('A1 partial mkdir of schemas/: no folder is left and a retry gets the same name', async () => {
    const storage = new PartialMkdir();
    const failed = await createProject(
      storage,
      { root: ROOT, name: 'Chat App' },
      clockAt(FIRST_DAY),
    );

    expect(failed.ok).toBe(false);
    expect(await names(storage, ROOT)).toEqual([]);
    const retry = unwrap(
      await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
    );

    expect(retry.dir).toBe(DIR);
  });

  it('A2 mkdir of schemas/ fails before touching anything: no folder, same name on retry', async () => {
    const storage = createScriptedStorage();

    storage.failOn('mkdir', { match: (path) => path.endsWith('/schemas') });
    expect(
      (await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY))).ok,
    ).toBe(false);
    expect(await names(storage, ROOT)).toEqual([]);
    expect(
      unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)))
        .dir,
    ).toBe(DIR);
  });

  it('A3 a write failure of project.json: listProjects stays empty and the retry is listed once', async () => {
    const storage = createScriptedStorage();

    storage.failOn('writeText', { match: isManifestPath });
    expect(
      (await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY))).ok,
    ).toBe(false);
    expect(unwrap(await listProjects(storage, ROOT))).toEqual([]);
    expect(await names(storage, ROOT)).toEqual([]);
    unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)));
    const listed = unwrap(await listProjects(storage, ROOT));

    expect(listed.map((entry) => entry.dir)).toEqual([DIR]);
  });

  it('A4 a foreign sub-folder with a file (another process) keeps the folder and the file', async () => {
    const storage = createScriptedStorage();
    const parked = storage.hold('mkdir', `${DIR}/schemas`);

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });
    const creating = createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY));

    await parked.reached;
    await storage.inner.mkdir(`${DIR}/assets`);
    await storage.inner.writeText(`${DIR}/assets/logo.svg`, 'theirs');
    parked.release();
    expect((await creating).ok).toBe(false);
    expect(await storage.readText(`${DIR}/assets/logo.svg`)).toBe('theirs');
  });

  it('A5 a foreign empty sub-folder next to schemas/ keeps the folder (it is not only our schemas/)', async () => {
    const storage = createScriptedStorage();
    const parked = storage.hold('mkdir', `${DIR}/schemas`);

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });
    const creating = createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY));

    await parked.reached;
    await storage.inner.mkdir(`${DIR}/other`);
    parked.release();
    expect((await creating).ok).toBe(false);
    expect(await storage.exists(`${DIR}/other`)).toBe(true);
  });

  it('A6 schemas/ holding only an empty sub-folder is not empty: the folder stays', async () => {
    const storage = createScriptedStorage();
    const parked = storage.hold('mkdir', `${DIR}/schemas`);

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });
    const creating = createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY));

    await parked.reached;
    await storage.inner.mkdir(`${DIR}/schemas/sub`);
    parked.release();
    expect((await creating).ok).toBe(false);
    expect(await storage.exists(`${DIR}/schemas/sub`)).toBe(true);
  });

  it('A7 a folder that appeared after the listing of the root (empty schemas/ only) is not removed', async () => {
    const storage = new FolderAppearsAfterListing();

    storage.failOn('writeText', { match: isManifestPath, times: Infinity });
    expect(
      (await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY))).ok,
    ).toBe(false);
    expect(await storage.exists(`${DIR}/schemas`)).toBe(true);
  });

  it('A8 suffix name: a failure of chat-app-2 removes only chat-app-2; the retry gets chat-app-2 again', async () => {
    const storage = createScriptedStorage();

    unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)));
    storage.failOn('writeText', { match: isManifestPath });
    expect(
      (await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY))).ok,
    ).toBe(false);
    expect(await names(storage, ROOT)).toEqual(['chat-app']);
    expect(await names(storage, DIR)).toEqual(['project.json', 'schemas']);
    expect(
      unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)))
        .dir,
    ).toBe('/projects/chat-app-2');
  });

  it('A9 normal path: a successful create never removes anything', async () => {
    const storage = createScriptedStorage();

    unwrap(await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)));
    expect(
      storage.log.filter((call) => call.op === 'remove' || call.op === 'removeEmptyDir'),
    ).toEqual([]);
    expect(await names(storage, DIR)).toEqual(['project.json', 'schemas']);
  });

  it('A11 mkdir that made <dir>/schemas and still failed: the folder this call made is removed', async () => {
    const storage = new LateFailMkdir();

    expect(
      (await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY))).ok,
    ).toBe(false);
    expect(await names(storage, ROOT)).toEqual([]);
  });

  it('A12 the same late mkdir failure on a folder that appeared after the listing keeps the folder', async () => {
    const storage = new FolderAppearsAfterListing(true);

    expect(
      (await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY))).ok,
    ).toBe(false);
    expect(await storage.exists(`${DIR}/schemas`)).toBe(true);
  });

  it('A10 the returned error is the write error even when the cleanup (removeEmptyDir) throws a different error', async () => {
    const storage = createScriptedStorage();

    storage.failOn('writeText', { match: isManifestPath });
    storage.failOn('removeEmptyDir', {
      match: () => true,
      times: Infinity,
      error: new StorageError('not_a_directory', 'cleanup', { path: DIR }),
    });
    const failed = await createProject(
      storage,
      { root: ROOT, name: 'Chat App' },
      clockAt(FIRST_DAY),
    );

    expect(failed).toEqual({
      ok: false,
      error: { code: 'io', path: `${DIR}/project.json`, storageCode: 'io' },
    });
    // The cleanup did run (both steps tried, each one threw), so the assertion above is about the swallowed error
    expect(
      storage.log.filter((call) => call.op === 'removeEmptyDir').map((call) => call.path),
    ).toEqual([`${DIR}/schemas`, DIR]);
  });
});

describe('createProject: the cleanup against a concurrent create of the same name', () => {
  it('R1 a project that the second create reported as created survives the cleanup of the first', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());

    await storage.mkdir(ROOT);
    // A: its project.json write fails, and the removal of the folder is parked so that B can write in that window.
    storage.failOn('writeText', { match: `${DIR}/project.json`, times: 1 });
    const recursive = storage.hold('remove', DIR);
    const emptyOnly = storage.hold('removeEmptyDir', DIR);
    // B's write is parked until A's cleanup has reached its removal of the folder.
    const manifestWrite = storage.hold('writeText', `${DIR}/project.json`);
    const firstProject = createProject(
      storage,
      { root: ROOT, name: 'Chat App' },
      clockAt(FIRST_DAY),
    );
    const secondProject = createProject(
      storage,
      { root: ROOT, name: 'Chat App' },
      clockAt(FIRST_DAY),
    );

    await Promise.race([recursive.reached, emptyOnly.reached]);
    manifestWrite.release();
    const created = await secondProject;

    expect(created.ok).toBe(true);
    recursive.release();
    emptyOnly.release();
    expect((await firstProject).ok).toBe(false);
    expect((await openProject(storage, DIR)).ok).toBe(true);
  });

  it('R2 parked at the schemas/ step: B survives, is listed, and its first schema can be created', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());

    await storage.mkdir(ROOT);
    storage.failOn('writeText', { match: `${DIR}/project.json`, times: 1 });
    const parked = storage.hold('removeEmptyDir', `${DIR}/schemas`);
    const manifestWrite = storage.hold('writeText', `${DIR}/project.json`);
    const firstProject = createProject(
      storage,
      { root: ROOT, name: 'Chat App' },
      clockAt(FIRST_DAY),
    );
    const secondProject = createProject(
      storage,
      { root: ROOT, name: 'Chat App' },
      clockAt(FIRST_DAY),
    );

    await parked.reached;
    manifestWrite.release();
    const created = await secondProject;

    parked.release();
    expect((await firstProject).ok).toBe(false);
    expect(created.ok).toBe(true);
    const opened = unwrap(await openProject(storage, DIR));

    expect(unwrap(await listProjects(storage, ROOT)).map((entry) => entry.dir)).toEqual([DIR]);
    // The cleanup of A took B's still-empty schemas/ away; creating the first schema must still work
    expect((await createSchema({ adapter: storage, project: opened }, 'Main')).ok).toBe(true);
    expect((await storage.list(`${DIR}/schemas`)).length).toBe(1);
  });
});
