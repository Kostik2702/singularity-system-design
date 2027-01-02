import { describe, expect, it } from 'vitest';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeProject } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { createProject, deleteSchema } from '@/storage/projects/projects';

interface HeldCase {
  heldName: string;
  otherText: string;
  left: readonly string[];
}

interface UnreadCase {
  unread: string;
  schema: string;
  contracts: string;
  left: readonly string[];
}

interface RemovedCase {
  schema: string;
  contracts: string;
  removed: readonly string[];
}

interface SweepCase {
  schema: string;
  contracts: string;
  left: readonly string[];
}

interface SheetRow {
  sheet: string;
  isLeftByOrdinary: boolean;
  isLeftByOwnOnly: boolean;
}

// The file system wins over the string key: a file it takes for the file of a live entry (APFS folds `ᾷ` U+1FB7 and `Α`
// U+0342 U+0345 into one name, `pathKey` does not) is never removed.

const ROOT = '/projects';
const DIR = '/projects/chat-app';
const SCHEMAS = `${DIR}/schemas`;

function contractsText(schemaId: unknown, rest: object = {}): string {
  return JSON.stringify({ formatVersion: 1, schemaId, edges: {}, ...rest });
}

/** A real contracts file of a schema that is not in any project of these tests. */
const ORPHAN = contractsText('sch_gone');

interface IdentifiedOptions {
  isThrowing?: boolean;
}

/**
 * Memory with a `fileId` that is scripted: `aliases` maps a path to an id (two paths of one id are one file to the
 * "file system"), a path that is not there has no id. `calls` records every path asked.
 */
class IdentifiedStorage implements StorageAdapter {
  readonly calls: string[] = [];
  constructor(
    private readonly inner: MemoryStorage,
    private readonly aliases: Readonly<Record<string, string>>,
    { isThrowing = false }: IdentifiedOptions = {},
  ) {
    this.isThrowing = isThrowing;
  }

  private readonly isThrowing: boolean;
  fileId(path: string): Promise<string | null> {
    this.calls.push(path);

    if (this.isThrowing) {
      return Promise.reject(new Error('no id'));
    }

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

async function names(storage: StorageAdapter): Promise<string[]> {
  return (await storage.list(SCHEMAS)).map((entry) => entry.name);
}

/** A project folder whose project.json lists `listed` (file names under schemas/) and whose schemas/ holds `onDisk`. */
async function projectWith(
  inner: MemoryStorage,
  listed: readonly string[],
  onDisk: readonly string[],
) {
  const created = unwrap(
    await createProject(inner, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
  );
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

function pathOf(name: string): string {
  return `${SCHEMAS}/${name}`;
}

const GREEK_NAME_A = 'ᾷ';
const GREEK_NAME_B = 'ᾼ͂';

describe('deleteSchema keeps a file the file system takes for one of a live entry', () => {
  it('keeps the schema file and the contracts file of the id of a remaining entry', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, [`${GREEK_NAME_A}.json`, `${GREEK_NAME_B}.json`], []);

    await inner.writeText(pathOf(`${GREEK_NAME_A}.json`), 'one file for the system');
    await inner.writeText(pathOf(`${GREEK_NAME_A}.contracts.json`), 'live contracts');
    const storage = new IdentifiedStorage(inner, {
      [pathOf(`${GREEK_NAME_A}.json`)]: 'dev:ino:1',
      [pathOf(`${GREEK_NAME_B}.json`)]: 'dev:ino:1',
      [pathOf(`${GREEK_NAME_A}.contracts.json`)]: 'dev:ino:2',
      [pathOf(`${GREEK_NAME_B}.contracts.json`)]: 'dev:ino:2',
    });

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await storage.readText(pathOf(`${GREEK_NAME_A}.json`))).toBe('one file for the system');
    expect(await storage.readText(pathOf(`${GREEK_NAME_A}.contracts.json`))).toBe('live contracts');
  });

  it('control: files of ids no remaining entry has are removed', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], ['a.json']);

    await ownContracts(inner);
    const storage = new IdentifiedStorage(inner, {
      [pathOf('a.json')]: 'dev:ino:1',
      [pathOf('a.contracts.json')]: 'dev:ino:2',
      [pathOf('b.json')]: 'dev:ino:3',
      [pathOf('b.contracts.json')]: 'dev:ino:4',
    });

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual([]);
  });

  /** `a.contracts.json` of the deleted `sch_0`: `projectWith` plants that of a gone schema, which stays. */
  const ownContracts = (inner: MemoryStorage) =>
    inner.writeText(pathOf('a.contracts.json'), contractsText('sch_0'));

  it('a fileId that throws counts as no id: the key decides and the deletion does not fail', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], ['a.json']);

    await ownContracts(inner);
    const storage = new IdentifiedStorage(inner, {}, { isThrowing: true });

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual([]);
  });

  it('files without ids are removed by the key, as before', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], ['a.json']);

    await ownContracts(inner);
    const storage = new IdentifiedStorage(inner, { [pathOf('b.json')]: 'dev:ino:3' });

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual([]);
  });

  it('an adapter without fileId removes by the key, as before', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], ['a.json']);

    await ownContracts(inner);
    unwrap(await deleteSchema({ adapter: inner, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(inner)).toEqual([]);
  });

  it('a path a key still holds is kept without asking the file system', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'a'], ['a.json', 'a.contracts.json']);
    const storage = new IdentifiedStorage(inner, {});

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toContain('a.contracts.json');
    // The deleted schema file is the one thing asked about
    expect(storage.calls).toEqual([pathOf('a.json')]);
  });

  it('asks for the ids of the remaining entries once for the schema file and the contracts file together', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], ['a.json', 'a.contracts.json']);
    const storage = new IdentifiedStorage(inner, {
      [pathOf('a.json')]: 'dev:ino:1',
      [pathOf('a.contracts.json')]: 'dev:ino:2',
    });

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    // Both files of the deleted entry + both files of the remaining one, once
    expect(storage.calls).toHaveLength(4);
  });

  it('does not look the ids of the remaining entries up while the candidates have none', async () => {
    const inner = new MemoryStorage();
    const project = await projectWith(inner, ['a.json', 'b.json'], []);
    const storage = new IdentifiedStorage(inner, {});

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    // The candidates have no id: the live ones are never looked up
    expect(storage.calls).toEqual([pathOf('a.json'), pathOf('a.contracts.json')]);
  });
});

/** The log of `storage` as `op name`, the project folder cut off. */
function calls(storage: ScriptedStorage): string[] {
  return storage.log.map((call) => `${call.op} ${call.path.slice(DIR.length + 1)}`);
}

function has(storage: StorageAdapter, name: string): Promise<boolean> {
  return storage.exists(pathOf(name));
}

describe('deleteSchema removes only what the ids inside the two files do not give to a live schema', () => {
  // Schema `sch_0` (a.json, a.contracts.json) is deleted, `sch_1` (b.json) stays, `sch_gone` is in no project
  const json = (keys: object): string => JSON.stringify({ formatVersion: 1, ...keys });
  const schemaOf = (id: unknown): string => json({ id, nodes: [{ id: 'sch_1' }] });
  const NOT_JSON = '<<<<<<< HEAD\n{ "id": "sch_1", "schemaId": "sch_1" }';
  const sheetPathA = 'a.json';
  const contractsPath = 'a.contracts.json';

  type Left = readonly string[];
  const NONE: Left = [];

  const setup = async (schema: string, contracts: string) => {
    const inner = new MemoryStorage();
    const project = await projectWith(
      inner,
      [sheetPathA, 'b.json'],
      ['b.json', 'b.contracts.json'],
    );

    await inner.writeText(pathOf(sheetPathA), schema);
    await inner.writeText(pathOf(contractsPath), contracts);
    const storage = new ScriptedStorage(inner);

    return { inner, project, storage };
  };

  /** Deletes `sch_0`: it succeeds and the files of `sch_1` stay; gives the files of `sch_0` that are left. */
  const deleteSchemaA = async ({ inner, project, storage }: Awaited<ReturnType<typeof setup>>) => {
    const deleted = unwrap(
      await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)),
    );

    expect(deleted.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
    expect(await has(inner, 'b.json')).toBe(true);
    expect(await has(inner, 'b.contracts.json')).toBe(true);

    return (await names(inner)).filter((name) => name.startsWith('a.')).sort();
  };

  it.each<[string, SweepCase]>([
    // Of a live schema: stays, by either key, whatever the second key and the other file say
    [
      'schema of B, contracts of A',
      { schema: schemaOf('sch_1'), contracts: contractsText('sch_0'), left: [sheetPathA] },
    ],
    [
      'schema of B, contracts of a gone schema',
      { schema: schemaOf('sch_1'), contracts: ORPHAN, left: [contractsPath, sheetPathA] },
    ],
    [
      'schema of B, contracts of B',
      {
        schema: schemaOf('sch_1'),
        contracts: contractsText('sch_1'),
        left: [contractsPath, sheetPathA],
      },
    ],
    [
      'schema of A, contracts of B',
      { schema: schemaOf('sch_0'), contracts: contractsText('sch_1'), left: [contractsPath] },
    ],
    [
      'schema of a gone one, contracts of B',
      {
        schema: schemaOf('sch_gone'),
        contracts: contractsText('sch_1'),
        left: [contractsPath, sheetPathA],
      },
    ],
    [
      'contracts of B as the schema file',
      { schema: contractsText('sch_1'), contracts: contractsText('sch_0'), left: [sheetPathA] },
    ],
    [
      'schema of B as the contracts file',
      { schema: schemaOf('sch_0'), contracts: schemaOf('sch_1'), left: [contractsPath] },
    ],
    [
      'id of A and schemaId of B in the schema file',
      {
        schema: json({ id: 'sch_0', schemaId: 'sch_1' }),
        contracts: contractsText('sch_0'),
        left: [sheetPathA],
      },
    ],
    [
      'schemaId of A and id of B in the contracts file',
      {
        schema: schemaOf('sch_0'),
        contracts: json({ schemaId: 'sch_0', id: 'sch_1' }),
        left: [contractsPath],
      },
    ],
    // Of a known owner that is not live: goes, and is not saved by the other file
    ['both of A', { schema: schemaOf('sch_0'), contracts: contractsText('sch_0'), left: NONE }],
    // Contracts that name another schema stay, in the project or not
    [
      'both of a gone schema',
      { schema: schemaOf('sch_gone'), contracts: ORPHAN, left: [contractsPath, sheetPathA] },
    ],
    [
      'contracts of a gone schema with the id of A as `id`',
      {
        schema: schemaOf('sch_0'),
        contracts: json({ schemaId: 'sch_gone', id: 'sch_0' }),
        left: [contractsPath],
      },
    ],
    [
      'the two files of A swapped',
      { schema: contractsText('sch_0'), contracts: schemaOf('sch_0'), left: NONE },
    ],
    [
      'contracts of A next to contracts of B',
      { schema: contractsText('sch_0'), contracts: contractsText('sch_1'), left: [contractsPath] },
    ],
    [
      'schema of B next to schema of A',
      { schema: schemaOf('sch_1'), contracts: schemaOf('sch_0'), left: [sheetPathA] },
    ],
    [
      'an unreadable id next to a known schemaId, contracts of B',
      {
        schema: json({ id: 'sch_\uFFFD', schemaId: 'sch_0' }),
        contracts: contractsText('sch_1'),
        left: [contractsPath],
      },
    ],
    // Of an unknown owner: stays only with a live second file
    [
      'schema of B, contracts not JSON',
      { schema: schemaOf('sch_1'), contracts: NOT_JSON, left: [contractsPath, sheetPathA] },
    ],
    [
      'schema not JSON, contracts of B',
      { schema: NOT_JSON, contracts: contractsText('sch_1'), left: [contractsPath, sheetPathA] },
    ],
    [
      'schema of A, contracts not JSON',
      { schema: schemaOf('sch_0'), contracts: NOT_JSON, left: NONE },
    ],
    [
      'schema not JSON, contracts of A',
      { schema: NOT_JSON, contracts: contractsText('sch_0'), left: NONE },
    ],
    [
      'schema not JSON, contracts of a gone schema',
      { schema: NOT_JSON, contracts: ORPHAN, left: [contractsPath] },
    ],
    ['both not JSON', { schema: NOT_JSON, contracts: NOT_JSON, left: NONE }],
  ])('%s', async (_label, { schema, contracts, left }) => {
    const made = await setup(schema, contracts);

    expect(await deleteSchemaA(made)).toEqual([...left].sort());

    if (left.includes(sheetPathA)) {
      expect(await made.inner.readText(pathOf(sheetPathA))).toBe(schema);
    }

    if (left.includes(contractsPath)) {
      expect(await made.inner.readText(pathOf(contractsPath))).toBe(contracts);
    }
  });

  const orphanOf = (keys: object = {}): string => contractsText('sch_gone', keys);

  it.each<[string, string]>([
    ['as written', orphanOf({ edges: { e1: {} } })],
    ['of a newer format', orphanOf({ formatVersion: 9 })],
    ['with a BOM', `\uFEFF${orphanOf()}`],
    ['without edges', json({ schemaId: 'sch_gone' })],
    ['with an empty id', orphanOf({ id: '' })],
    ['with a numeric id', orphanOf({ id: 1 })],
  ])(
    'contracts of another schema in place of the sheet stay as they are: %s',
    async (_label, text) => {
      const made = await setup(text, contractsText('sch_0'));

      expect(await deleteSchemaA(made)).toEqual([sheetPathA]);

      // Bytes, not text: reading a text drops the BOM
      expect(await made.inner.readBytes(pathOf(sheetPathA))).toEqual(
        new TextEncoder().encode(text),
      );
      expect(calls(made.storage).filter((call) => !/^(list|exists) /.test(call))).toEqual([
        'readText project.json',
        'writeText project.json',
        `readBytes schemas/${sheetPathA}`,
        `readBytes schemas/${contractsPath}`,
        `remove schemas/${contractsPath}`,
      ]);
    },
  );

  it.each<[string, SweepCase]>([
    ['of A', { schema: orphanOf(), contracts: contractsText('sch_0'), left: [sheetPathA] }],
    [
      'of B',
      { schema: orphanOf(), contracts: contractsText('sch_1'), left: [contractsPath, sheetPathA] },
    ],
    ['of Z', { schema: orphanOf(), contracts: ORPHAN, left: [contractsPath, sheetPathA] }],
    ['without an owner', { schema: orphanOf(), contracts: NOT_JSON, left: [sheetPathA] }],
  ])(
    'the second file does not change that: contracts %s',
    async (_label, { schema, contracts, left }) => {
      expect(await deleteSchemaA(await setup(schema, contracts))).toEqual(left);
    },
  );

  it('the sheet stays when the second file cannot be read or is not there', async () => {
    const unread = await setup(orphanOf(), contractsText('sch_0'));

    unread.storage.failOn('readBytes', { match: pathOf(contractsPath) });
    expect(await deleteSchemaA(unread)).toEqual([contractsPath, sheetPathA]);

    const alone = await setup(orphanOf(), '');

    await alone.inner.remove(pathOf(contractsPath));
    expect(await deleteSchemaA(alone)).toEqual([sheetPathA]);
  });

  // What lies under the name of the sheet; `isLeftBy…` say whether it stays after each kind of deletion
  const GOES = { isLeftByOrdinary: false, isLeftByOwnOnly: false };
  const STAYS = { isLeftByOrdinary: true, isLeftByOwnOnly: true };
  const STAYS_IN_OWN_ONLY = { isLeftByOrdinary: false, isLeftByOwnOnly: true };

  const rows: [string, SheetRow][] = [
    ['the sheet of A', { sheet: schemaOf('sch_0'), ...GOES }],
    [
      'id of A and schemaId of B',
      {
        sheet: json({ id: 'sch_0', schemaId: 'sch_1' }),
        isLeftByOrdinary: true,
        isLeftByOwnOnly: false,
      },
    ],
    ['contracts of A', { sheet: contractsText('sch_0'), ...STAYS_IN_OWN_ONLY }],
    ['the sheet of B', { sheet: schemaOf('sch_1'), ...STAYS }],
    ['contracts of B', { sheet: contractsText('sch_1'), ...STAYS }],
    [
      'schemaId of B with the id of Z',
      { sheet: json({ id: 'sch_gone', schemaId: 'sch_1' }), ...STAYS },
    ],
    [
      'schemaId of B with a U+FFFD id',
      { sheet: json({ id: 'sch_\uFFFD', schemaId: 'sch_1' }), ...STAYS },
    ],
    ['contracts of Z', { sheet: orphanOf(), ...STAYS }],
    ['the sheet of Z', { sheet: schemaOf('sch_gone'), ...STAYS }],
    [
      'a U+FFFD id with schemaId of A',
      { sheet: json({ id: 'sch_\uFFFD', schemaId: 'sch_0' }), ...STAYS_IN_OWN_ONLY },
    ],
    [
      'a U+FFFD id with schemaId of Z',
      { sheet: json({ id: 'sch_\uFFFD', schemaId: 'sch_gone' }), ...STAYS_IN_OWN_ONLY },
    ],
    ['a file without an owner', { sheet: NOT_JSON, ...STAYS_IN_OWN_ONLY }],
  ];

  it.each(rows)('under the name of the sheet, an ordinary deletion: %s', async (_label, row) => {
    const made = await setup(row.sheet, contractsText('sch_0'));

    const left = await deleteSchemaA(made);

    expect(left).toEqual(row.isLeftByOrdinary ? [sheetPathA] : []);
  });

  it.each(rows)('under the name of the sheet, the entry already gone: %s', async (_label, row) => {
    const made = await setup(row.sheet, contractsText('sch_0'));
    const { manifest } = made.project;
    const schemas = manifest.schemas.filter((entry) => entry.id !== 'sch_0');

    await made.inner.writeText(`${DIR}/project.json`, serializeProject({ ...manifest, schemas }));
    const left = await deleteSchemaA(made);

    expect(left).toEqual(row.isLeftByOwnOnly ? [sheetPathA] : []);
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
      expect(await deleteSchemaA(await setup(content, contractsText('sch_0')))).toEqual(NONE);
      expect(await deleteSchemaA(await setup(schemaOf('sch_0'), content))).toEqual(NONE);
    });

    it('stays next to a file of a live schema', async () => {
      expect(await deleteSchemaA(await setup(content, contractsText('sch_1')))).toEqual([
        contractsPath,
        sheetPathA,
      ]);
      expect(await deleteSchemaA(await setup(schemaOf('sch_1'), content))).toEqual([
        contractsPath,
        sheetPathA,
      ]);
    });
  });

  it.each([
    ['no formatVersion', (id: string) => JSON.stringify({ schemaId: id, edges: {} })],
    ['a newer formatVersion', (id: string) => json({ formatVersion: 9, schemaId: id })],
    ['a BOM', (id: string) => `\uFEFF${contractsText(id)}`],
    ['schemaId as the last key', (id: string) => JSON.stringify({ edges: {}, schemaId: id })],
    ['a nested schemaId', (id: string) => contractsText(id, { e1: { schemaId: 'sch_0' } })],
  ])('the owner of the contracts is told by the top schemaId: %s', async (_label, text) => {
    expect(await deleteSchemaA(await setup(schemaOf('sch_0'), text('sch_gone')))).toEqual([
      contractsPath,
    ]);
    expect(await deleteSchemaA(await setup(schemaOf('sch_0'), text('sch_0')))).toEqual(NONE);
  });

  it.each(['SCH_1', 'sch_1 ', 'constructor', '__proto__'])(
    'the id is compared exactly: %j is not a live one',
    async (id) => {
      expect(await deleteSchemaA(await setup(schemaOf(id), contractsText('sch_1')))).toEqual([
        contractsPath,
        sheetPathA,
      ]);
    },
  );

  // U+FFFD in a key does not name an owner, unless the key is the id of the deleted schema itself
  const BAD_ID = 'sch_\uFFFD';

  it.each<[string, SweepCase]>([
    [
      'schema of A, contracts of B',
      { schema: schemaOf(BAD_ID), contracts: contractsText('sch_1'), left: [contractsPath] },
    ],
    [
      'schema of B, contracts of A',
      { schema: schemaOf('sch_1'), contracts: contractsText(BAD_ID), left: [sheetPathA] },
    ],
    [
      'id of A and schemaId of B in the schema file, contracts of A',
      {
        schema: json({ id: BAD_ID, schemaId: 'sch_1' }),
        contracts: contractsText(BAD_ID),
        left: [sheetPathA],
      },
    ],
  ])(
    'the id of the deleted schema holds U+FFFD: %s',
    async (_label, { schema, contracts, left }) => {
      const { inner, project, storage } = await setup(schema, contracts);
      const schemas = project.manifest.schemas.map((entry) =>
        entry.id === 'sch_0' ? { ...entry, id: BAD_ID } : entry,
      );
      const renamed = { ...project, manifest: { ...project.manifest, schemas } };

      await inner.writeText(`${DIR}/project.json`, serializeProject(renamed.manifest));
      const deleted = unwrap(
        await deleteSchema({ adapter: storage, project: renamed }, BAD_ID, clockAt(FIRST_DAY)),
      );

      expect(deleted.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
      expect((await names(inner)).filter((name) => name.startsWith('a.'))).toEqual(left);

      if (left.includes(sheetPathA)) {
        expect(await inner.readText(pathOf(sheetPathA))).toBe(schema);
      }

      if (left.includes(contractsPath)) {
        expect(await inner.readText(pathOf(contractsPath))).toBe(contracts);
      }
    },
  );

  it.each<[string, UnreadCase]>([
    [
      'the schema file, contracts of A',
      {
        unread: sheetPathA,
        schema: schemaOf('sch_1'),
        contracts: contractsText('sch_0'),
        left: [sheetPathA],
      },
    ],
    [
      'the schema file, contracts not JSON',
      { unread: sheetPathA, schema: schemaOf('sch_1'), contracts: NOT_JSON, left: [sheetPathA] },
    ],
    [
      'the schema file, contracts of B',
      {
        unread: sheetPathA,
        schema: schemaOf('sch_0'),
        contracts: contractsText('sch_1'),
        left: [contractsPath, sheetPathA],
      },
    ],
    [
      'the contracts file, schema of A',
      {
        unread: contractsPath,
        schema: schemaOf('sch_0'),
        contracts: contractsText('sch_1'),
        left: [contractsPath],
      },
    ],
    [
      'the contracts file, schema not JSON',
      {
        unread: contractsPath,
        schema: NOT_JSON,
        contracts: contractsText('sch_1'),
        left: [contractsPath],
      },
    ],
    [
      'the contracts file, schema of B',
      {
        unread: contractsPath,
        schema: schemaOf('sch_1'),
        contracts: contractsText('sch_0'),
        left: [contractsPath, sheetPathA],
      },
    ],
  ])(
    'a file that cannot be read stays and says nothing about the other one: %s',
    async (_label, { unread, schema, contracts, left }) => {
      const made = await setup(schema, contracts);

      made.storage.failOn('readBytes', { match: pathOf(unread) });
      expect(await deleteSchemaA(made)).toEqual([...left].sort());
      expect(calls(made.storage)).not.toContain(`remove schemas/${unread}`);
    },
  );

  it.each<[string, Left]>([
    [sheetPathA, [sheetPathA]],
    [contractsPath, [contractsPath]],
  ])('a failed removal of %s does not stop the other one', async (name, left) => {
    const made = await setup(schemaOf('sch_0'), contractsText('sch_0'));

    made.storage.failOn('remove', { match: pathOf(name) });
    expect(await deleteSchemaA(made)).toEqual(left);
  });

  it.each<[string, HeldCase]>([
    ['the schema file', { heldName: sheetPathA, otherText: NOT_JSON, left: [sheetPathA] }],
    ['the contracts file', { heldName: contractsPath, otherText: NOT_JSON, left: [contractsPath] }],
  ])(
    'a path the file system gives to a live schema stays, and does not save the other file: %s',
    async (_label, { heldName, otherText, left }) => {
      const live = json({ id: 'sch_1', schemaId: 'sch_1' });
      const { inner, project } = await setup(
        heldName === sheetPathA ? live : otherText,
        heldName === contractsPath ? live : otherText,
      );
      const reads: string[] = [];
      const storage = new IdentifiedStorage(inner, {
        [pathOf(heldName)]: 'dev:ino:1',
        [pathOf('b.json')]: 'dev:ino:1',
      });
      const readBytes = storage.readBytes.bind(storage);

      storage.readBytes = (path) => {
        reads.push(path);

        return readBytes(path);
      };

      unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
      expect((await names(inner)).filter((name) => name.startsWith('a.'))).toEqual(left);
      expect(reads).toEqual([pathOf(heldName === sheetPathA ? contractsPath : sheetPathA)]);
    },
  );

  it.each<[string, RemovedCase]>([
    [
      'both of A',
      {
        schema: schemaOf('sch_0'),
        contracts: contractsText('sch_0'),
        removed: [sheetPathA, contractsPath],
      },
    ],
    [
      'schema of B',
      { schema: schemaOf('sch_1'), contracts: contractsText('sch_0'), removed: [contractsPath] },
    ],
    [
      'schema not JSON, contracts of B',
      { schema: NOT_JSON, contracts: contractsText('sch_1'), removed: [] },
    ],
  ])(
    'the journal: project.json, both reads, then the removals: %s',
    async (_label, { schema, contracts, removed }) => {
      const made = await setup(schema, contracts);

      await deleteSchemaA(made);
      expect(calls(made.storage).filter((call) => !/^(list|exists) /.test(call))).toEqual([
        'readText project.json',
        'writeText project.json',
        `readBytes schemas/${sheetPathA}`,
        `readBytes schemas/${contractsPath}`,
        ...removed.map((name) => `remove schemas/${name}`),
      ]);
    },
  );

  it('a project.json that is not written: no file of the pair is read or removed', async () => {
    const { storage, project } = await setup(schemaOf('sch_1'), contractsText('sch_0'));

    storage.failOn('writeText', { match: `${DIR}/project.json` });
    expect(
      await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)),
    ).toMatchObject({
      ok: false,
      error: { code: 'io' },
    });
    expect(calls(storage).filter((call) => call.includes('schemas/'))).toEqual([]);
  });
});
