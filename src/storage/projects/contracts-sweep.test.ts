import { describe, expect, it } from 'vitest';
import type { ProjectSchemaEntry } from '../../model';
import { MemoryStorage } from '../adapters/memory/memory-storage';
import type { StorageAdapter, StorageEntry } from '../adapter';
import { serializeProject } from '../serialization';
import { unwrap } from '../testing/results';
import { ScriptedStorage } from '../testing/scripted-storage';
import { createProject, deleteSchema, openProject } from './projects';

// What the file system says about a file wins over the string key (SSD-513): a file the system takes for the file of a
// live entry (APFS folds `ᾷ` U+1FB7 and `Α` U+0342 U+0345 into one name, `pathKey` does not) is never removed.

const ROOT = '/projects';
const DIR = '/projects/chat-app';
const SCHEMAS = `${DIR}/schemas`;
const T0 = '2026-01-01T00:00:00.000Z';
const at = (iso: string): { now: () => Date } => ({ now: () => new Date(iso) });
const contractsText = (schemaId: unknown, rest: object = {}): string =>
  JSON.stringify({ formatVersion: 1, schemaId, edges: {}, ...rest });
/** A real contracts file of a schema that is not in any project of these tests. */
const ORPHAN = contractsText('sch_gone');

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
  for (const name of onDisk) {
    const text = name.includes('.contracts.') ? ORPHAN : `text of ${name}`;
    await inner.writeText(`${SCHEMAS}/${name}`, text);
  }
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
      await inner.writeText(p(`${GREEK_A}.contracts.json`), ORPHAN);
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

// Whose a contracts file is, is said by the `schemaId` inside it (3.2.2): the sweep reads only what it is about to
// remove, and removes only what names a schema that is not in project.json.

/** Every candidate of the sweep has its own id: a file system that tells the files apart, as ext4 does. */
const ownIdEach = (inner: MemoryStorage, files: readonly string[]): StorageAdapter =>
  new IdentifiedStorage(inner, Object.fromEntries(files.map((f, i) => [p(f), `dev:ino:${i}`])));

/** The log of `storage` as `op name`, the project folder cut off. */
const calls = (storage: ScriptedStorage): string[] =>
  storage.log.map((c) => `${c.op} ${c.path.slice(DIR.length + 1)}`);

const has = (storage: StorageAdapter, name: string): Promise<boolean> => storage.exists(p(name));

describe('the cleanup at open keeps the contracts of a live schema whatever the name of the file', () => {
  const FILES = [
    'new.json',
    'new.contracts.json',
    'old.contracts.json',
    'old-2.contracts.json',
    'gone.contracts.json',
  ];
  it.each([
    ['memory without fileId', (inner: MemoryStorage): StorageAdapter => inner],
    [
      'memory with a fileId of its own for every file',
      (inner: MemoryStorage) => ownIdEach(inner, FILES),
    ],
  ])('%s: the files stay byte for byte through two opens', async (_label, wrap) => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['new.json'], FILES);
    const live = contractsText('sch_0', { note: 'old name' });
    for (const name of FILES.slice(1, 4)) await inner.writeText(p(name), live);
    const storage = wrap(inner);
    for (let open = 0; open < 2; open += 1) {
      unwrap(await openProject(storage, DIR));
      for (const name of FILES.slice(1, 4)) expect(await inner.readText(p(name)), name).toBe(live);
      expect(await has(inner, 'gone.contracts.json')).toBe(false);
    }
  });

  it.each([
    ['formatVersion 2', (id: string) => contractsText(id, { formatVersion: 2 })],
    ['no formatVersion', (id: string) => JSON.stringify({ schemaId: id, edges: {} })],
    ['edges that are a number', (id: string) => contractsText(id, { edges: 7 })],
    ['schemaId as the last key', (id: string) => JSON.stringify({ edges: {}, schemaId: id })],
    ['a BOM', (id: string) => `\uFEFF${contractsText(id)}`],
  ])('the owner is told by schemaId: %s', async (_label, text) => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'dead-x.contracts.json']);
    await inner.writeText(p('live-x.contracts.json'), text('sch_0'));
    await inner.writeText(p('dead-x.contracts.json'), text('sch_gone'));
    unwrap(await openProject(inner, DIR));
    expect(await has(inner, 'live-x.contracts.json')).toBe(true);
    expect(await has(inner, 'dead-x.contracts.json')).toBe(false);
  });

  it.each([
    ['sch_gone', 'sch_0', false],
    ['sch_0', 'sch_gone', true],
  ])('a nested schemaId does not count: top %s, nested %s', async (top, nested, kept) => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json']);
    const text = JSON.stringify({
      edges: { e1: { example: { schemaId: nested } } },
      schemaId: top,
    });
    await inner.writeText(p('x.contracts.json'), text);
    unwrap(await openProject(inner, DIR));
    expect(await has(inner, 'x.contracts.json')).toBe(kept);
  });

  it.each(['SCH_0', 'sch_0 ', 'constructor', 'toString', '__proto__'])(
    'an id that only looks like a live or a built-in name does not keep the file: %j',
    async (id) => {
      const inner = new MemoryStorage();
      await projectWith(inner, ['a.json'], ['a.json']);
      await inner.writeText(p('x.contracts.json'), contractsText(id));
      unwrap(await openProject(inner, DIR));
      expect(await has(inner, 'x.contracts.json')).toBe(false);
    },
  );
});

describe('the cleanup at open keeps a file whose owner cannot be told', () => {
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
  const badByte = bytes(contractsText('sch_?'));
  badByte[badByte.indexOf('?'.charCodeAt(0))] = 0xe9;

  it.each([
    ['text that is not JSON', bytes('not json')],
    ['JSON cut in the middle', bytes(ORPHAN.slice(0, -5))],
    ['nothing', bytes('')],
    ['an array holding an object with a schemaId', bytes(`[${ORPHAN}]`)],
    ['null', bytes('null')],
    ['no schemaId', bytes('{"formatVersion":1,"edges":{}}')],
    ['a schemaId inside edges only', bytes('{"edges":{"schemaId":"sch_gone"}}')],
    ['a number as schemaId', bytes(contractsText(5))],
    ['an empty schemaId', bytes(contractsText(''))],
    ['U+FFFD in schemaId', bytes(contractsText('sch_\uFFFD'))],
    ['a byte that is not UTF-8 in schemaId', badByte],
  ])('%s', async (_label, content) => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'gone.contracts.json']);
    await inner.writeBytes(p('x.contracts.json'), content);
    for (let open = 0; open < 2; open += 1) {
      unwrap(await openProject(inner, DIR));
      expect(await inner.readBytes(p('x.contracts.json'))).toEqual(content);
      expect(await has(inner, 'gone.contracts.json')).toBe(false);
    }
  });

  it('a candidate that cannot be read stays for the next open, the others are handled', async () => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'b.contracts.json', 'c.contracts.json']);
    const storage = new ScriptedStorage(inner);
    storage.failOn('readBytes', p('b.contracts.json'));
    unwrap(await openProject(storage, DIR));
    expect(await has(inner, 'b.contracts.json')).toBe(true);
    expect(await has(inner, 'c.contracts.json')).toBe(false);
    unwrap(await openProject(storage, DIR));
    expect(await has(inner, 'b.contracts.json')).toBe(false);
  });

  it('a candidate that is gone by the time of the read is not removed and is no error', async () => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'b.contracts.json']);
    const storage = new ScriptedStorage(inner);
    unwrap(await openWhile(storage, 'b.contracts.json', () => inner.remove(p('b.contracts.json'))));
    expect(calls(storage).filter((c) => c.startsWith('remove '))).toEqual([]);
  });
});

describe('deleteSchema removes only what the ids inside the two files do not give to a live schema', () => {
  // schema `sch_0` (a.json, a.contracts.json) is deleted, `sch_1` (b.json) stays, `sch_gone` is in no project
  const json = (keys: object): string => JSON.stringify({ formatVersion: 1, ...keys });
  const schemaOf = (id: unknown): string => json({ id, nodes: [{ id: 'sch_1' }] });
  const NOT_JSON = '<<<<<<< HEAD\n{ "id": "sch_1", "schemaId": "sch_1" }';
  const A = 'a.json';
  const C = 'a.contracts.json';
  type Left = readonly string[];
  const NONE: Left = [];

  const setup = async (schema: string, contracts: string) => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, [A, 'b.json'], ['b.json', 'b.contracts.json']);
    await inner.writeText(p(A), schema);
    await inner.writeText(p(C), contracts);
    const storage = new ScriptedStorage(inner);
    return { inner, project, storage };
  };
  /** Deletes `sch_0`: the deletion succeeds, the files of `sch_1` are there; gives the files of `sch_0` that are left. */
  const deleteA = async ({ inner, project, storage }: Awaited<ReturnType<typeof setup>>) => {
    const deleted = unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(deleted.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
    expect(await has(inner, 'b.json')).toBe(true);
    expect(await has(inner, 'b.contracts.json')).toBe(true);
    return (await names(inner)).filter((name) => name.startsWith('a.')).sort();
  };

  it.each<[string, string, string, Left]>([
    // of a live schema: stays, by either key, whatever the second key and the other file say
    ['schema of B, contracts of A', schemaOf('sch_1'), contractsText('sch_0'), [A]],
    ['schema of B, contracts of a gone schema', schemaOf('sch_1'), ORPHAN, [A]],
    ['schema of B, contracts of B', schemaOf('sch_1'), contractsText('sch_1'), [C, A]],
    ['schema of A, contracts of B', schemaOf('sch_0'), contractsText('sch_1'), [C]],
    ['schema of a gone one, contracts of B', schemaOf('sch_gone'), contractsText('sch_1'), [C]],
    ['contracts of B as the schema file', contractsText('sch_1'), contractsText('sch_0'), [A]],
    ['schema of B as the contracts file', schemaOf('sch_0'), schemaOf('sch_1'), [C]],
    [
      'id of A and schemaId of B in the schema file',
      json({ id: 'sch_0', schemaId: 'sch_1' }),
      contractsText('sch_0'),
      [A],
    ],
    [
      'schemaId of A and id of B in the contracts file',
      schemaOf('sch_0'),
      json({ schemaId: 'sch_0', id: 'sch_1' }),
      [C],
    ],
    // of a known owner that is not live: goes, and is not saved by the other file
    ['both of A', schemaOf('sch_0'), contractsText('sch_0'), NONE],
    ['both of a gone schema', schemaOf('sch_gone'), ORPHAN, NONE],
    ['the two files of A swapped', contractsText('sch_0'), schemaOf('sch_0'), NONE],
    ['contracts of A next to contracts of B', contractsText('sch_0'), contractsText('sch_1'), [C]],
    ['schema of B next to schema of A', schemaOf('sch_1'), schemaOf('sch_0'), [A]],
    [
      'an unreadable id next to a known schemaId, contracts of B',
      json({ id: 'sch_\uFFFD', schemaId: 'sch_0' }),
      contractsText('sch_1'),
      [C],
    ],
    // of an unknown owner: stays only with a live second file
    ['schema of B, contracts not JSON', schemaOf('sch_1'), NOT_JSON, [C, A]],
    ['schema not JSON, contracts of B', NOT_JSON, contractsText('sch_1'), [C, A]],
    ['schema of A, contracts not JSON', schemaOf('sch_0'), NOT_JSON, NONE],
    ['schema not JSON, contracts of A', NOT_JSON, contractsText('sch_0'), NONE],
    ['schema not JSON, contracts of a gone schema', NOT_JSON, ORPHAN, NONE],
    ['both not JSON', NOT_JSON, NOT_JSON, NONE],
  ])('%s', async (_label, schema, contracts, left) => {
    const made = await setup(schema, contracts);
    expect(await deleteA(made)).toEqual([...left].sort());
    if (left.includes(A)) expect(await made.inner.readText(p(A))).toBe(schema);
    if (left.includes(C)) expect(await made.inner.readText(p(C))).toBe(contracts);
  });

  describe.each([
    ['not JSON', NOT_JSON],
    ['empty', ''],
    ['null', 'null'],
    ['an array', `[${schemaOf('sch_1')}]`],
    ['without a key', json({ nodes: [{ id: 'sch_1', schemaId: 'sch_1' }] })],
    ['of numbers', json({ id: 1, schemaId: 1 })],
    ['of an array as a key', json({ id: ['sch_1'], schemaId: ['sch_1'] })],
    ['of empty keys', json({ id: '', schemaId: '' })],
    ['of U+FFFD in the keys', json({ id: 'sch_\uFFFD', schemaId: 'sch_\uFFFD' })],
  ])('a file that does not say whose it is: %s', (_label, content) => {
    it('goes next to a file of the deleted schema', async () => {
      expect(await deleteA(await setup(content, contractsText('sch_0')))).toEqual(NONE);
      expect(await deleteA(await setup(schemaOf('sch_0'), content))).toEqual(NONE);
    });
    it('stays next to a file of a live schema', async () => {
      expect(await deleteA(await setup(content, contractsText('sch_1')))).toEqual([C, A]);
      expect(await deleteA(await setup(schemaOf('sch_1'), content))).toEqual([C, A]);
    });
  });

  it.each(['SCH_1', 'sch_1 ', 'constructor', '__proto__'])(
    'the id is compared exactly: %j is not a live one',
    async (id) => {
      expect(await deleteA(await setup(schemaOf(id), contractsText('sch_1')))).toEqual([C]);
    },
  );

  // U+FFFD in a key does not name an owner, unless the key is the id of the deleted schema itself
  const BAD_ID = 'sch_\uFFFD';
  it.each<[string, string, string, Left]>([
    ['schema of A, contracts of B', schemaOf(BAD_ID), contractsText('sch_1'), [C]],
    ['schema of B, contracts of A', schemaOf('sch_1'), contractsText(BAD_ID), [A]],
    [
      'id of A and schemaId of B in the schema file, contracts of A',
      json({ id: BAD_ID, schemaId: 'sch_1' }),
      contractsText(BAD_ID),
      [A],
    ],
  ])('the id of the deleted schema holds U+FFFD: %s', async (_label, schema, contracts, left) => {
    const { inner, project, storage } = await setup(schema, contracts);
    const schemas = project.manifest.schemas.map((e) =>
      e.id === 'sch_0' ? { ...e, id: BAD_ID } : e,
    );
    const renamed = { ...project, manifest: { ...project.manifest, schemas } };
    await inner.writeText(`${DIR}/project.json`, serializeProject(renamed.manifest));
    const deleted = unwrap(await deleteSchema(storage, renamed, BAD_ID, at(T0)));
    expect(deleted.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
    expect((await names(inner)).filter((name) => name.startsWith('a.'))).toEqual(left);
    if (left.includes(A)) expect(await inner.readText(p(A))).toBe(schema);
    if (left.includes(C)) expect(await inner.readText(p(C))).toBe(contracts);
  });

  it.each<[string, string, string, string, Left]>([
    ['the schema file, contracts of A', A, schemaOf('sch_1'), contractsText('sch_0'), [A]],
    ['the schema file, contracts not JSON', A, schemaOf('sch_1'), NOT_JSON, [A]],
    ['the schema file, contracts of B', A, schemaOf('sch_0'), contractsText('sch_1'), [C, A]],
    ['the contracts file, schema of A', C, schemaOf('sch_0'), contractsText('sch_1'), [C]],
    ['the contracts file, schema not JSON', C, NOT_JSON, contractsText('sch_1'), [C]],
    ['the contracts file, schema of B', C, schemaOf('sch_1'), contractsText('sch_0'), [C, A]],
  ])(
    'a file that cannot be read stays and says nothing about the other one: %s',
    async (_label, unread, schema, contracts, left) => {
      const made = await setup(schema, contracts);
      made.storage.failOn('readBytes', p(unread));
      expect(await deleteA(made)).toEqual([...left].sort());
      expect(calls(made.storage)).not.toContain(`remove schemas/${unread}`);
    },
  );

  it.each<[string, Left]>([
    [A, [A]],
    [C, [C]],
  ])('a failed removal of %s does not stop the other one', async (name, left) => {
    const made = await setup(schemaOf('sch_0'), contractsText('sch_0'));
    made.storage.failOn('remove', p(name));
    expect(await deleteA(made)).toEqual(left);
  });

  it.each<[string, string, string, Left]>([
    ['the schema file', A, NOT_JSON, [A]],
    ['the contracts file', C, NOT_JSON, [C]],
  ])(
    'a path the file system gives to a live schema stays, and does not save the other file: %s',
    async (_label, heldName, otherText, left) => {
      const live = json({ id: 'sch_1', schemaId: 'sch_1' });
      const { inner, project } = await setup(
        heldName === A ? live : otherText,
        heldName === C ? live : otherText,
      );
      const reads: string[] = [];
      const storage = new IdentifiedStorage(inner, {
        [p(heldName)]: 'dev:ino:1',
        [p('b.json')]: 'dev:ino:1',
      });
      const readBytes = storage.readBytes.bind(storage);
      storage.readBytes = (path) => {
        reads.push(path);
        return readBytes(path);
      };
      unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
      expect((await names(inner)).filter((name) => name.startsWith('a.'))).toEqual(left);
      expect(reads).toEqual([p(heldName === A ? C : A)]);
    },
  );

  it.each<[string, string, string, readonly string[]]>([
    ['both of A', schemaOf('sch_0'), contractsText('sch_0'), [A, C]],
    ['schema of B', schemaOf('sch_1'), contractsText('sch_0'), [C]],
    ['schema not JSON, contracts of B', NOT_JSON, contractsText('sch_1'), []],
  ])(
    'the journal: project.json, both reads, then the removals: %s',
    async (_label, schema, contracts, removed) => {
      const made = await setup(schema, contracts);
      await deleteA(made);
      expect(calls(made.storage).filter((c) => !/^(list|exists) /.test(c))).toEqual([
        'readText project.json',
        'writeText project.json',
        `readBytes schemas/${A}`,
        `readBytes schemas/${C}`,
        ...removed.map((name) => `remove schemas/${name}`),
      ]);
    },
  );

  it('a project.json that is not written: no file of the pair is read or removed', async () => {
    const { storage, project } = await setup(schemaOf('sch_1'), contractsText('sch_0'));
    storage.failOn('writeText', `${DIR}/project.json`);
    expect(await deleteSchema(storage, project, 'sch_0', at(T0))).toMatchObject({
      ok: false,
      error: { code: 'io' },
    });
    expect(calls(storage).filter((c) => c.includes('schemas/'))).toEqual([]);
  });
});

/** Opens with the read of `name` parked, runs `meanwhile`, lets the open end. */
async function openWhile(
  storage: ScriptedStorage,
  name: string,
  meanwhile: () => Promise<unknown>,
): Promise<Awaited<ReturnType<typeof openProject>>> {
  const held = storage.hold('readBytes', p(name));
  const opening = openProject(storage, DIR);
  const read = await Promise.race([held.reached.then(() => true), opening.then(() => false)]);
  expect(read, `the open reads ${name}`).toBe(true);
  await meanwhile();
  held.release();
  return opening;
}

/** project.json with the entries `listed` (`[id, file]`). */
async function writeManifestOf(
  inner: MemoryStorage,
  listed: readonly (readonly [string, string])[],
): Promise<void> {
  const created = await projectWith(new MemoryStorage(), [], []);
  const schemas = listed.map(([id, file]) => ({ id, file, name: id }));
  // the same project rewritten by another writer: its id stays (SSD-799)
  const { id } = JSON.parse(await inner.readText(`${DIR}/project.json`)) as { id: string };
  await inner.writeText(
    `${DIR}/project.json`,
    serializeProject({ ...created.manifest, id, schemas }),
  );
}

describe('the cleanup at open reads project.json again before it removes', () => {
  it.each([
    ['the id of the file has appeared', ['sch_new', 'schemas/new.json']],
    ['an entry schemas/orders holds the name', ['sch_b', 'schemas/orders']],
    ['an entry schemas/Orders.json holds the name', ['sch_b', 'schemas/Orders.json']],
    ['an entry is the file itself', ['sch_b', 'schemas/orders.contracts.json']],
  ] as const)('%s: the file stays', async (_label, entry) => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'zz.contracts.json']);
    await inner.writeText(p('orders.contracts.json'), contractsText('sch_new'));
    const storage = new ScriptedStorage(inner);
    unwrap(
      await openWhile(storage, 'zz.contracts.json', () =>
        writeManifestOf(inner, [['sch_0', 'schemas/a.json'], entry]),
      ),
    );
    expect(await has(inner, 'orders.contracts.json')).toBe(true);
    expect(await has(inner, 'zz.contracts.json')).toBe(false);
  });

  it('the fresh list only takes files off: a schema dropped meanwhile loses its file at the next open', async () => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json', 'zz.contracts.json']);
    await inner.writeText(p('x.contracts.json'), contractsText('sch_0'));
    const storage = new ScriptedStorage(inner);
    unwrap(await openWhile(storage, 'zz.contracts.json', () => writeManifestOf(inner, [])));
    expect(await has(inner, 'x.contracts.json')).toBe(true);
    expect(await has(inner, 'zz.contracts.json')).toBe(false);
    unwrap(await openProject(storage, DIR));
    expect(await has(inner, 'x.contracts.json')).toBe(false);
  });

  const manifestAt = `${DIR}/project.json`;
  it.each([
    ['fails with io', async (s: ScriptedStorage) => s.failOn('readText', manifestAt)],
    ['is not JSON', async (s: ScriptedStorage) => s.inner.writeText(manifestAt, 'not json')],
    [
      'is of a newer format',
      async (s: ScriptedStorage) =>
        s.inner.writeText(
          manifestAt,
          (await s.inner.readText(manifestAt)).replace(
            /"formatVersion": *\d+/,
            '"formatVersion": 99',
          ),
        ),
    ],
    [
      'has two entries of one id',
      async (s: ScriptedStorage) =>
        writeManifestOf(s.inner as MemoryStorage, [
          ['sch_0', 'schemas/a.json'],
          ['sch_0', 'schemas/b.json'],
        ]),
    ],
    ['is gone', async (s: ScriptedStorage) => s.inner.remove(manifestAt)],
  ])('a project.json that %s removes nothing, the project opens', async (label, spoil) => {
    const inner = new MemoryStorage();
    const project = await projectWith(
      inner,
      ['a.json'],
      ['a.json', 'b.contracts.json', 'zz.contracts.json'],
    );
    const before = await inner.readText(manifestAt);
    const storage = new ScriptedStorage(inner);
    const opened = unwrap(await openWhile(storage, 'zz.contracts.json', () => spoil(storage)));
    expect(opened.manifest.schemas).toEqual(project.manifest.schemas);
    expect(calls(storage).filter((c) => c.startsWith('remove '))).toEqual([]);
    expect(await inner.exists(manifestAt)).toBe(label !== 'is gone');
    await inner.writeText(manifestAt, before);
    storage.clearFailures();
    unwrap(await openProject(storage, DIR));
    expect(await has(inner, 'b.contracts.json')).toBe(false);
    expect(await has(inner, 'zz.contracts.json')).toBe(false);
  });
});

describe('the journal of the cleanup at open', () => {
  const open = async (storage: ScriptedStorage) => {
    storage.log.length = 0;
    unwrap(await openProject(storage, DIR));
    return calls(storage);
  };

  it('without a candidate: nothing beyond what open did before', async () => {
    const inner = new MemoryStorage();
    await projectWith(
      inner,
      ['a.json'],
      ['a.json', 'a.contracts.json', 'a.contracts.20261218T102030Z.bak.json'],
    );
    const log = await open(new ScriptedStorage(inner));
    expect(log.map((c) => c.split(' ')[0]).sort()).toEqual(['list', 'list', 'list', 'readText']);
  });

  it('reads each candidate once and project.json once more, after the last read and before the first removal', async () => {
    const inner = new MemoryStorage();
    await projectWith(
      inner,
      ['a.json'],
      [
        'a.json',
        'a.contracts.json',
        'a.contracts.20261218T102030Z.bak.json',
        'b.contracts.json',
        'c.contracts.json',
      ],
    );
    await inner.writeText(p('x.contracts.json'), contractsText('sch_0'));
    const log = await open(new ScriptedStorage(inner));
    expect(log.filter((c) => !c.startsWith('list '))).toEqual([
      'readText project.json',
      'readBytes schemas/b.contracts.json',
      'readBytes schemas/c.contracts.json',
      'readBytes schemas/x.contracts.json',
      'readText project.json',
      'remove schemas/b.contracts.json',
      'remove schemas/c.contracts.json',
    ]);
  });

  it('when every candidate stays, project.json is not read again', async () => {
    const inner = new MemoryStorage();
    await projectWith(inner, ['a.json'], ['a.json']);
    await inner.writeText(p('x.contracts.json'), contractsText('sch_0'));
    await inner.writeText(p('y.contracts.json'), 'not json');
    const log = await open(new ScriptedStorage(inner));
    expect(log.filter((c) => !c.startsWith('list '))).toEqual([
      'readText project.json',
      'readBytes schemas/x.contracts.json',
      'readBytes schemas/y.contracts.json',
    ]);
  });
});
