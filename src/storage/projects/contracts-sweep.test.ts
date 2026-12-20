import { describe, expect, it } from 'vitest';
import type { ProjectSchemaEntry } from '../../model';
import { MemoryStorage } from '../adapters/memory/memory-storage';
import type { StorageAdapter, StorageEntry } from '../adapter';
import { serializeProject } from '../serialization';
import { unwrap } from '../testing/results';
import { createProject, deleteSchema, openProject } from './projects';

// What the file system says about a file wins over the string key (SSD-513): a file the system takes for the file of a
// live entry (APFS folds `ᾷ` U+1FB7 and `Α` U+0342 U+0345 into one name, `pathKey` does not) is never removed.

const ROOT = '/projects';
const DIR = '/projects/chat-app';
const SCHEMAS = `${DIR}/schemas`;
const T0 = '2026-01-01T00:00:00.000Z';
const at = (iso: string): { now: () => Date } => ({ now: () => new Date(iso) });

/**
 * Memory with a `fileId` that is scripted: `aliases` maps a path to an id (two paths of one id are one file to the
 * "file system"), a path that is not there has no id. `calls` records every path asked.
 */
class IdentifiedStorage implements StorageAdapter {
  readonly calls: string[] = [];
  constructor(
    private readonly inner: MemoryStorage,
    private readonly aliases: Readonly<Record<string, string>>,
    private readonly throwing = false,
  ) {}
  fileId(path: string): Promise<string | null> {
    this.calls.push(path);
    if (this.throwing) return Promise.reject(new Error('no id'));
    return Promise.resolve(this.aliases[path] ?? null);
  }
  readText(path: string): Promise<string> {
    return this.inner.readText(path);
  }
  readBytes(path: string): Promise<Uint8Array> {
    return this.inner.readBytes(path);
  }
  writeText(path: string, text: string): Promise<void> {
    return this.inner.writeText(path, text);
  }
  writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    return this.inner.writeBytes(path, bytes);
  }
  exists(path: string): Promise<boolean> {
    return this.inner.exists(path);
  }
  list(dir: string): Promise<StorageEntry[]> {
    return this.inner.list(dir);
  }
  mkdir(dir: string): Promise<void> {
    return this.inner.mkdir(dir);
  }
  remove(path: string): Promise<void> {
    return this.inner.remove(path);
  }
  removeEmptyDir(path: string): Promise<void> {
    return this.inner.removeEmptyDir(path);
  }
  join(...parts: string[]): string {
    return this.inner.join(...parts);
  }
}

const names = async (storage: StorageAdapter): Promise<string[]> =>
  (await storage.list(SCHEMAS)).map((entry) => entry.name);

/** A project folder whose project.json lists `listed` (file names under schemas/) and whose schemas/ holds `onDisk`. */
async function projectWith(
  inner: MemoryStorage,
  listed: readonly string[],
  onDisk: readonly string[],
) {
  const created = unwrap(await createProject(inner, ROOT, 'Chat App', at(T0)));
  const schemas: ProjectSchemaEntry[] = listed.map((file, i) => ({
    id: `sch_${i}`,
    file: `schemas/${file}`,
    name: `S${i}`,
  }));
  await inner.writeText(`${DIR}/project.json`, serializeProject({ ...created.manifest, schemas }));
  for (const name of onDisk) await inner.writeText(`${SCHEMAS}/${name}`, `text of ${name}`);
  return { dir: created.dir, manifest: { ...created.manifest, schemas } };
}

const p = (name: string): string => `${SCHEMAS}/${name}`;
const GREEK_A = 'ᾷ';
const GREEK_B = 'ᾼ͂';

describe('the cleanup at open keeps a file the file system takes for one of a live entry', () => {
  it.each([
    ['the id of the live schema file', `${GREEK_B}.json`],
    ['the id of the live contracts file', 'a.contracts.json'],
  ])(
    'an unlisted contracts file with %s stays, though no key holds it',
    async (_label, liveName) => {
      const inner = new MemoryStorage();
      const project = await projectWith(inner, ['a.json'], ['a.json', `${GREEK_B}.json`]);
      await inner.writeText(p(`${GREEK_A}.contracts.json`), 'live contracts');
      const storage = new IdentifiedStorage(inner, {
        [p(`${GREEK_A}.contracts.json`)]: 'dev:ino:1',
        [p(liveName)]: 'dev:ino:1',
        [p('a.json')]: liveName === 'a.contracts.json' ? 'dev:ino:9' : 'dev:ino:1',
      });
      unwrap(await openProject(storage, project.dir));
      expect(await names(storage)).toContain(`${GREEK_A}.contracts.json`);
    },
  );

  it('control: a file of another id is removed', async () => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'gone.contracts.json']);
    const storage = new IdentifiedStorage(inner, {
      [p('gone.contracts.json')]: 'dev:ino:2',
      [p('a.json')]: 'dev:ino:1',
    });
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['a.json']);
  });

  it('a file without an id is removed by the key, as before', async () => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'gone.contracts.json']);
    const storage = new IdentifiedStorage(inner, { [p('a.json')]: 'dev:ino:1' });
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['a.json']);
  });

  it('an adapter without fileId removes by the key, as before', async () => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'gone.contracts.json']);
    expect('fileId' in inner).toBe(false);
    unwrap(await openProject(inner, DIR));
    expect(await names(inner)).toEqual(['a.json']);
  });

  it('a fileId that throws counts as no id: the key decides and the open does not fail', async () => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'gone.contracts.json']);
    const storage = new IdentifiedStorage(inner, {}, true);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['a.json']);
  });

  it('asks nothing when there is no candidate: every file is held by a key or is not a contracts file', async () => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json', 'b.json'], ['a.json', 'a.contracts.json', 'b.json']);
    const storage = new IdentifiedStorage(inner, {});
    unwrap(await openProject(storage, DIR));
    expect(storage.calls).toEqual([]);
  });

  it('asks for the ids of the live entries once for the whole pass, however many candidates', async () => {
    const inner = new MemoryStorage();
    await projectWith(
      inner,
      ['a.json', 'b.json'],
      ['a.json', 'b.json', 'x.contracts.json', 'y.contracts.json', 'z.contracts.json'],
    );
    const ids = Object.fromEntries(
      ['x', 'y', 'z'].map((stem, i) => [p(`${stem}.contracts.json`), `dev:ino:${i + 10}`]),
    );
    const storage = new IdentifiedStorage(inner, ids);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['a.json', 'b.json']);
    // 3 candidates + (S and C of 2 entries) once
    expect(storage.calls).toHaveLength(3 + 4);
  });
});

describe('deleteSchema keeps a file the file system takes for one of a live entry', () => {
  it('keeps the schema file and the contracts file of the id of a remaining entry', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, [`${GREEK_A}.json`, `${GREEK_B}.json`], []);
    await inner.writeText(p(`${GREEK_A}.json`), 'one file for the system');
    await inner.writeText(p(`${GREEK_A}.contracts.json`), 'live contracts');
    const storage = new IdentifiedStorage(inner, {
      [p(`${GREEK_A}.json`)]: 'dev:ino:1',
      [p(`${GREEK_B}.json`)]: 'dev:ino:1',
      [p(`${GREEK_A}.contracts.json`)]: 'dev:ino:2',
      [p(`${GREEK_B}.contracts.json`)]: 'dev:ino:2',
    });
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await storage.readText(p(`${GREEK_A}.json`))).toBe('one file for the system');
    expect(await storage.readText(p(`${GREEK_A}.contracts.json`))).toBe('live contracts');
  });

  it('control: files of ids no remaining entry has are removed', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], ['a.json', 'a.contracts.json']);
    const storage = new IdentifiedStorage(inner, {
      [p('a.json')]: 'dev:ino:1',
      [p('a.contracts.json')]: 'dev:ino:2',
      [p('b.json')]: 'dev:ino:3',
      [p('b.contracts.json')]: 'dev:ino:4',
    });
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await names(storage)).toEqual([]);
  });

  it('files without ids are removed by the key, as before', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], ['a.json', 'a.contracts.json']);
    const storage = new IdentifiedStorage(inner, { [p('b.json')]: 'dev:ino:3' });
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await names(storage)).toEqual([]);
  });

  it('an adapter without fileId removes by the key, as before', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], ['a.json', 'a.contracts.json']);
    unwrap(await deleteSchema(inner, project, 'sch_0', at(T0)));
    expect(await names(inner)).toEqual([]);
  });

  it('a path a key still holds is kept without asking the file system', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'a'], ['a.json', 'a.contracts.json']);
    const storage = new IdentifiedStorage(inner, {});
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await names(storage)).toContain('a.contracts.json');
    // the deleted schema file is the one thing asked about
    expect(storage.calls).toEqual([p('a.json')]);
  });

  it('asks for the ids of the remaining entries once for the schema file and the contracts file together', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], ['a.json', 'a.contracts.json']);
    const storage = new IdentifiedStorage(inner, {
      [p('a.json')]: 'dev:ino:1',
      [p('a.contracts.json')]: 'dev:ino:2',
    });
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    // S and C of the deleted entry + S and C of the remaining one, once
    expect(storage.calls).toHaveLength(4);
  });

  it('does not look the ids of the remaining entries up while the candidates have none', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], []);
    const storage = new IdentifiedStorage(inner, {});
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    // the candidates have no id: the live ones are never looked up
    expect(storage.calls).toEqual([p('a.json'), p('a.contracts.json')]);
  });
});
