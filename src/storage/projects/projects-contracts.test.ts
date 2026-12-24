import { describe, expect, it } from 'vitest';
import { emptySchema } from '../../model';
import type { ProjectSchemaEntry } from '../../model';
import { MemoryStorage } from '../adapters/memory/memory-storage';
import type { StorageAdapter } from '../adapter';
import { serializeProject, serializeSchema } from '../serialization';
import { unwrap } from '../testing/results';
import { ScriptedStorage } from '../testing/scripted-storage';
import { contractsFileOf } from './contracts';
import { createProject, createSchema, deleteSchema, openProject, renameSchema } from './projects';

// Project operations with the contracts file (docs/contracts/architecture.md 3.2.2): create, delete, rename, open.

const ROOT = '/projects';
const DIR = '/projects/chat-app';
const SCHEMAS = `${DIR}/schemas`;
const T0 = '2026-01-01T00:00:00.000Z';
const at = (iso: string): { now: () => Date } => ({ now: () => new Date(iso) });

const names = async (storage: StorageAdapter): Promise<string[]> =>
  (await storage.list(SCHEMAS)).map((entry) => entry.name);

const contractsText = (schemaId: unknown): string =>
  JSON.stringify({ formatVersion: 1, schemaId, edges: {} });
/** A real contracts file of a schema that is not in any project of these tests. */
const ORPHAN = contractsText('sch_gone');

/** A project folder whose project.json lists exactly `files` (by file name) and whose schemas/ holds `onDisk`. */
async function projectWith(
  storage: StorageAdapter,
  listed: readonly string[],
  onDisk: readonly string[],
) {
  const created = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
  const schemas: ProjectSchemaEntry[] = listed.map((file, i) => ({
    id: `sch_${i}`,
    file,
    name: `S${i}`,
  }));
  await storage.writeText(
    `${DIR}/project.json`,
    serializeProject({ ...created.manifest, schemas }),
  );
  // every file of a contracts name is a real one: a test that keeps it then shows the rule, not the unknown owner
  for (const name of onDisk) {
    const text = /\.contracts\./i.test(name) ? ORPHAN : `text of ${name}`;
    await storage.writeText(`${SCHEMAS}/${name}`, text);
  }
  return { dir: created.dir, manifest: { ...created.manifest, schemas } };
}

describe('openProject removes the contracts files of deleted schemas (С-14)', () => {
  it('removes a file whose schema is gone, and nothing else', async () => {
    const storage = new MemoryStorage();
    await projectWith(
      storage,
      ['schemas/b.json'],
      ['b.json', 'a.contracts.json', 'b.contracts.json'],
    );
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['b.contracts.json', 'b.json']);
  });

  it('keeps the copies .bak.json of "Start over"', async () => {
    const storage = new MemoryStorage();
    const bak = [
      'a.contracts.20261218T102030Z.bak.json',
      'a.contracts.20261218T102030Z-2.bak.json',
    ];
    await projectWith(storage, [], [...bak, 'a.contracts.json']);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual([...bak].sort());
  });

  it('keeps the copies .bak.json in another case too: the sweep removes no more than before', async () => {
    const storage = new MemoryStorage();
    const bak = [
      'a.contracts.20261218t102030z.bak.json',
      'A.CONTRACTS.20261218T102030Z-2.BAK.JSON',
    ];
    await projectWith(storage, [], [...bak, 'a.contracts.json']);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual([...bak].sort());
  });

  it('keeps a name that does not end in exactly .contracts.json', async () => {
    const storage = new MemoryStorage();
    const kept = ['a.contracts.JSON', 'a.contracts.json.old', 'contracts.json'];
    await projectWith(storage, [], kept);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual([...kept].sort());
  });

  it('keeps a folder that has such a name', async () => {
    const storage = new MemoryStorage();
    await projectWith(storage, [], []);
    await storage.mkdir(`${SCHEMAS}/a.contracts.json`);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['a.contracts.json']);
  });

  it('keeps the file of a live schema when its schema file is missing (Gherkin: file of a live schema)', async () => {
    const storage = new MemoryStorage();
    await projectWith(storage, ['schemas/foo.json'], ['foo.contracts.json']);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['foo.contracts.json']);
  });

  it('keeps a file that project.json names as a schema file, whatever the case', async () => {
    for (const [entry, onDisk] of [
      ['schemas/foo.contracts.json', 'foo.contracts.json'],
      ['schemas/Foo.Contracts.json', 'foo.contracts.json'],
      ['schemas/foo.contracts.json', 'Foo.Contracts.json'],
    ] as const) {
      const storage = new MemoryStorage();
      await projectWith(storage, [entry], [onDisk]);
      unwrap(await openProject(storage, DIR));
      expect(await names(storage), `${entry} / ${onDisk}`).toEqual([onDisk]);
    }
  });

  it('keeps the contracts file of an entry whose file has no .json', async () => {
    const storage = new MemoryStorage();
    await projectWith(storage, ['schemas/a'], ['a', 'a.contracts.json']);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['a', 'a.contracts.json']);
  });

  it('keeps both files when the schema file exists without an entry (it stays, as it does now)', async () => {
    for (const schemaFile of ['a.json', 'A.json']) {
      const storage = new MemoryStorage();
      await projectWith(storage, [], [schemaFile, 'a.contracts.json']);
      unwrap(await openProject(storage, DIR));
      expect(await names(storage)).toEqual([schemaFile, 'a.contracts.json'].sort());
    }
  });

  it('a removal that fails does not fail the open and leaves the file for the next one', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    await projectWith(storage, [], ['a.contracts.json']);
    storage.failOn('remove', (path) => path.endsWith('a.contracts.json'));
    const opened = unwrap(await openProject(storage, DIR));
    expect(opened.manifest.schemas).toEqual([]);
    expect(await names(storage)).toEqual(['a.contracts.json']);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual([]);
  });

  it('a missing schemas folder is not an error', async () => {
    const storage = new MemoryStorage();
    await projectWith(storage, [], []);
    await storage.remove(SCHEMAS);
    expect(unwrap(await openProject(storage, DIR)).dir).toBe(DIR);
  });

  it('still removes the temporary file of an interrupted write of a contracts file (С-02)', async () => {
    const storage = new MemoryStorage();
    await projectWith(
      storage,
      ['schemas/a.json'],
      ['a.json', 'a.contracts.json', '.a.contracts.json.k3j9x.tmp'],
    );
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['a.contracts.json', 'a.json']);
  });

  // The rule of 3.2.2 against an oracle written the other way round: for every combination of entries of project.json
  // and files on disk, the contracts file `a.contracts.json` goes only if nothing of a live schema can be it.
  it('never removes anything alive: every combination of entries and files', async () => {
    const entryChoices = [
      'schemas/a.json',
      'schemas/a.contracts.json',
      'schemas/a',
      'schemas/A.JSON',
      'schemas/A.CONTRACTS.JSON',
      'schemas/b.json',
      'schemas/c.json',
    ];
    const diskChoices = [
      'a.json',
      'A.json',
      'b.json',
      'a.contracts.json',
      'a.contracts.20261218T102030Z.bak.json',
    ];
    let removed = 0;
    let kept = 0;
    for (let e = 0; e < 2 ** entryChoices.length; e += 1) {
      for (let d = 0; d < 2 ** diskChoices.length; d += 1) {
        const listed = entryChoices.filter((_, i) => (e >> i) & 1);
        const onDisk = diskChoices.filter((_, i) => (d >> i) & 1);
        const storage = new MemoryStorage();
        await projectWith(storage, listed, onDisk);
        unwrap(await openProject(storage, DIR));
        const after = await names(storage);

        const lowerFiles = listed.map((file) => file.toLowerCase());
        const alive =
          lowerFiles.includes('schemas/a.contracts.json') ||
          lowerFiles.includes('schemas/a.json') ||
          listed.some(
            (file) => contractsFileOf(file).toLowerCase() === 'schemas/a.contracts.json',
          ) ||
          onDisk.some((name) => name.toLowerCase() === 'a.json');
        const expected = onDisk.filter((name) => alive || name !== 'a.contracts.json');
        expect(after, `entries ${listed.join(',')} disk ${onDisk.join(',')}`).toEqual(
          [...expected].sort(),
        );
        if (onDisk.includes('a.contracts.json')) {
          if (alive) kept += 1;
          else removed += 1;
        }
      }
    }
    // the oracle met both outcomes many times: it is not vacuous
    expect(removed).toBeGreaterThanOrEqual(8);
    expect(kept).toBeGreaterThan(100);
  });
});

describe('openProject: paths compare as NFC and lower case', () => {
  it('keeps the contracts file of a live schema stored with the other Unicode form (NFD on disk, NFC in project.json)', async () => {
    const storage = new MemoryStorage();
    await projectWith(
      storage,
      ['schemas/caf\u00e9.json'],
      ['caf\u00e9.json', 'cafe\u0301.contracts.json', 'gone.contracts.json'],
    );
    unwrap(await openProject(storage, DIR));
    expect((await names(storage)).sort()).toEqual(
      ['caf\u00e9.json', 'cafe\u0301.contracts.json'].sort(),
    );
  });

  it('keeps the file named in project.json in the other form, and the file of the entry without .json', async () => {
    const storage = new MemoryStorage();
    await projectWith(
      storage,
      ['schemas/cafe\u0301.contracts.json', 'schemas/\u00c9clair'],
      ['caf\u00e9.contracts.json', '\u00e9clair.contracts.json'],
    );
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual([
      'caf\u00e9.contracts.json',
      '\u00e9clair.contracts.json',
    ]);
  });

  it('removes a contracts file whose schema is gone also when named in another form', async () => {
    const storage = new MemoryStorage();
    await projectWith(storage, ['schemas/other.json'], ['other.json', 'cafe\u0301.contracts.json']);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual(['other.json']);
  });
});

// APFS folds more than ASCII case: U+00DF (sharp s) reads as "ss" and U+017F (long s) as "s". A path that APFS sees as the
// file of a live schema is never removed and never handed to a new schema, so `pathKey` folds as wide as APFS does.
const FOLDED_PAIRS = [
  ['straße', 'strasse'],
  ['ſx', 'sx'],
  ['stra\u1e9ee', 'strasse'],
  ['c\u1e9e', 'css'],
] as const;

describe.each(FOLDED_PAIRS)('paths compare as APFS folds them: %s and %s', (wide, plain) => {
  it.each([
    [
      'the entry in the wide form, the file in the plain one',
      `${wide}.json`,
      `${plain}.contracts.json`,
    ],
    [
      'the entry in the plain form, the file in the wide one',
      `${plain}.json`,
      `${wide}.contracts.json`,
    ],
  ])('openProject keeps the contracts file of a live schema: %s', async (_, entry, contracts) => {
    const storage = new MemoryStorage();
    await projectWith(storage, [`schemas/${entry}`], [entry, contracts, 'gone.contracts.json']);
    unwrap(await openProject(storage, DIR));
    expect((await names(storage)).sort()).toEqual([entry, contracts].sort());
  });

  it('openProject keeps the file of an entry without .json held in the other form', async () => {
    const storage = new MemoryStorage();
    await projectWith(storage, [`schemas/${wide}`], [`${plain}.contracts.json`]);
    unwrap(await openProject(storage, DIR));
    expect(await names(storage)).toEqual([`${plain}.contracts.json`]);
  });

  it('openProject keeps the contracts file of a schema file that exists without an entry, in the other form', async () => {
    const storage = new MemoryStorage();
    await projectWith(
      storage,
      ['schemas/other.json'],
      ['other.json', `${wide}.json`, `${plain}.contracts.json`],
    );
    unwrap(await openProject(storage, DIR));
    expect((await names(storage)).sort()).toEqual(
      ['other.json', `${wide}.json`, `${plain}.contracts.json`].sort(),
    );
  });

  it.each([
    ['plain deleted, wide staying', `${plain}.json`, `${wide}.json`],
    ['wide deleted, plain staying', `${wide}.json`, `${plain}.json`],
  ])(
    'deleteSchema keeps the contracts file of the other live schema: %s',
    async (_, deleted, staying) => {
      const storage = new ScriptedStorage(new MemoryStorage());
      const project = await projectWith(storage, [`schemas/${deleted}`, `schemas/${staying}`], []);
      const c = contractsFileOf(deleted);
      await storage.writeText(`${SCHEMAS}/${c}`, 'contracts of the live schema');
      unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
      expect(await storage.readText(`${SCHEMAS}/${c}`)).toBe('contracts of the live schema');
    },
  );

  it('control: deleteSchema removes the contracts file when no live schema folds to its name', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(storage, [`schemas/${wide}.json`, 'schemas/b.json'], []);
    await storage.writeText(`${SCHEMAS}/${wide}.contracts.json`, 'x');
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await names(storage)).toEqual([]);
  });

  it.each([
    ['an entry', [`schemas/${wide}.json`], []],
    ['an entry without .json', [`schemas/${wide}`], []],
    ['a schema file on disk', [], [`${wide}.json`]],
    ['a contracts file on disk', [], [`${wide}.contracts.json`]],
  ])(
    'createSchema does not hand out the name held by %s in the other form',
    async (_, listed, onDisk) => {
      const storage = new MemoryStorage();
      const project = await projectWith(storage, listed, onDisk);
      const made = unwrap(await createSchema(storage, project, plain, at(T0)));
      expect(made.project.manifest.schemas.at(-1)!.file).toBe(`schemas/${plain}-2.json`);
    },
  );
});

// Two folds in a row: capital sharp s (U+1E9E) lower-cases to U+00DF, which only the second pass turns into "ss". The
// key ends in NFC: Greek iota with dialytika and tonos is one code point (U+0390) or a capital letter plus an accent
// (U+03AA U+0301), and a sharp s with an accent folds to "ss" plus the accent, which NFC composes to "s" and an accented
// "s" (U+015B) on the other spelling's side: without the last NFC these pairs get different keys.
const SHARP_S = ['stra\u1e9ee', 'stra\u00dfe', 'strasse'] as const;
const ALIASES: (readonly [string, string])[] = [
  ...SHARP_S.flatMap((a) => SHARP_S.filter((b) => b !== a).map((b) => [a, b] as const)),
  ['\u0390', '\u03aa\u0301'],
  ['\u03aa\u0301', '\u0390'],
  ['stra\u1e9e\u0301e', 'stra\u00df\u0301e'],
  ['stra\u00df\u0301e', 'stra\u1e9e\u0301e'],
];

describe.each(ALIASES)('one name on APFS: %s and %s', (entryForm, fileForm) => {
  it('openProject keeps the contracts file of a live schema', async () => {
    const storage = new MemoryStorage();
    await projectWith(
      storage,
      [`schemas/${entryForm}.json`],
      [`${entryForm}.json`, `${fileForm}.contracts.json`, 'gone.contracts.json'],
    );
    unwrap(await openProject(storage, DIR));
    expect((await names(storage)).sort()).toEqual(
      [`${entryForm}.json`, `${fileForm}.contracts.json`].sort(),
    );
  });

  it('deleteSchema keeps the contracts file of the other live schema', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      [`schemas/${fileForm}.json`, `schemas/${entryForm}.json`],
      [],
    );
    await storage.writeText(
      `${SCHEMAS}/${fileForm}.contracts.json`,
      'contracts of the live schema',
    );
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await storage.readText(`${SCHEMAS}/${fileForm}.contracts.json`)).toBe(
      'contracts of the live schema',
    );
  });
});

describe.each(['stra\u1e9ee', 'stra\u00dfe'])(
  'createSchema "strasse" with the schema file %s.json present',
  (existing) => {
    it('takes the next name and leaves the first schema alone', async () => {
      const storage = new MemoryStorage();
      const project = await projectWith(
        storage,
        [`schemas/${existing}.json`],
        [`${existing}.json`],
      );
      const made = unwrap(await createSchema(storage, project, 'strasse', at(T0)));
      expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/strasse-2.json');
      expect(await storage.readText(`${SCHEMAS}/${existing}.json`)).toBe(
        `text of ${existing}.json`,
      );
      expect(await storage.exists(`${SCHEMAS}/strasse.json`)).toBe(false);
    });
  },
);

describe('createSchema and the contracts files', () => {
  it('writes the schema file only: no contracts file is created (FR-96)', async () => {
    const storage = new MemoryStorage();
    const project = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
    unwrap(await createSchema(storage, project, 'Orders', at(T0)));
    expect(await names(storage)).toEqual(['orders.json']);
  });

  it.each([
    ['a contracts file on disk', [], ['foo.contracts.json']],
    ['a contracts file on disk, other case', [], ['FOO.CONTRACTS.JSON']],
    ['an entry of project.json pointing at it', ['schemas/foo.contracts.json'], []],
    ['an entry pointing at it, other case', ['schemas/Foo.Contracts.json'], []],
  ] as const)('does not give a name taken by %s', async (_n, listed, onDisk) => {
    const storage = new MemoryStorage();
    const project = await projectWith(storage, listed, onDisk);
    const made = unwrap(await createSchema(storage, project, 'Foo', at(T0)));
    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/foo-2.json');
    expect(await storage.exists(`${SCHEMAS}/foo.json`)).toBe(false);
    expect(await storage.exists(`${SCHEMAS}/foo-2.json`)).toBe(true);
  });

  it('skips every taken number: foo, foo-2 are both the owners of a contracts file', async () => {
    const storage = new MemoryStorage();
    const project = await projectWith(storage, [], ['foo.contracts.json', 'foo-2.contracts.json']);
    const made = unwrap(await createSchema(storage, project, 'Foo', at(T0)));
    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/foo-3.json');
  });

  it.each([
    ['schemas/orders', 'Orders', 'schemas/orders-2.json'],
    ['schemas/ORDERS', 'Orders', 'schemas/orders-2.json'],
    ['schemas/orders.json', 'Orders', 'schemas/orders-2.json'],
    ['schemas/sub/orders', 'Orders', 'schemas/orders.json'],
  ])(
    'an entry %s holds orders.contracts.json: the new schema "%s" does not share it',
    async (listed, title, expected) => {
      const storage = new MemoryStorage();
      const project = await projectWith(storage, [listed], []);
      const made = unwrap(await createSchema(storage, project, title, at(T0)));
      expect(made.project.manifest.schemas.at(-1)!.file).toBe(expected);
      const files = made.project.manifest.schemas.map((e) => contractsFileOf(e.file.toLowerCase()));
      expect(new Set(files).size).toBe(files.length);
    },
  );

  it('the pair schemas/a and schemas/a.json (one contracts file) holds a, a-2 free is a-2', async () => {
    const storage = new MemoryStorage();
    const project = await projectWith(storage, ['schemas/a'], ['a']);
    const made = unwrap(await createSchema(storage, project, 'A', at(T0)));
    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/a-2.json');
  });

  it('a name that nobody holds is still the plain one; copies .bak.json do not hold a name', async () => {
    const storage = new MemoryStorage();
    const project = await projectWith(storage, [], ['bar.contracts.20261218T102030Z.bak.json']);
    const made = unwrap(await createSchema(storage, project, 'Bar', at(T0)));
    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/bar.json');
  });
});

describe('deleteSchema and the contracts file', () => {
  const setup = async (onDisk: readonly string[] = ['orders.json', 'orders.contracts.json']) => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      ['schemas/orders.json', 'schemas/other.json'],
      [...onDisk, 'other.json'],
    );
    storage.log.length = 0;
    return { storage, project };
  };

  it('removes the entry, the schema file and the contracts file, in this order', async () => {
    const { storage, project } = await setup();
    const result = unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(result.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
    expect(await names(storage)).toEqual(['other.json']);
    expect(
      storage.log
        .filter((c) => c.op === 'writeText' || c.op === 'remove')
        .map((c) => `${c.op} ${c.path.split('/').pop()}`),
    ).toEqual(['writeText project.json', 'remove orders.json', 'remove orders.contracts.json']);
  });

  it('is fine without a contracts file', async () => {
    const { storage, project } = await setup(['orders.json']);
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await names(storage)).toEqual(['other.json']);
  });

  it('a failed removal of the contracts file does not fail the deletion; the next open removes it', async () => {
    const { storage, project } = await setup();
    storage.failOn('remove', (path) => path.endsWith('orders.contracts.json'));
    const result = unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(result.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'other.json']);
    const reopened = unwrap(await openProject(storage, DIR));
    expect(reopened.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
    expect(await names(storage)).toEqual(['other.json']);
  });

  it('a failed removal of the schema file does not keep the contracts file', async () => {
    const { storage, project } = await setup();
    storage.failOn('remove', (path) => path.endsWith('orders.json'));
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await names(storage)).toEqual(['orders.json', 'other.json']);
  });

  it('writes project.json first: when it fails nothing is removed', async () => {
    const { storage, project } = await setup();
    storage.failOn('writeText', `${DIR}/project.json`);
    expect(await deleteSchema(storage, project, 'sch_0', at(T0))).toMatchObject({ ok: false });
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json', 'other.json']);
  });

  it('never removes a file that is the file of another schema', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      ['schemas/orders.json', 'schemas/orders.contracts.json'],
      ['orders.json', 'orders.contracts.json'],
    );
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await names(storage)).toEqual(['orders.contracts.json']);
  });

  it('a file of another case that is the file of another schema stays too', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      ['schemas/orders.json', 'schemas/Orders.Contracts.json'],
      ['orders.json', 'orders.contracts.json'],
    );
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await names(storage)).toEqual(['orders.contracts.json']);
  });
});

describe('deleteSchema keeps a contracts file that a schema still in the project holds', () => {
  // the contracts file of `schemas/a` and of `schemas/a.json` is the same file: it belongs to the one that stays
  it.each([
    ['schemas/a.json', 'schemas/a'],
    ['schemas/a', 'schemas/a.json'],
    ['schemas/A', 'schemas/a.json'],
    ['schemas/a.json', 'schemas/A'],
    ['schemas/cafe\u0301', 'schemas/caf\u00e9.json'],
    ['schemas/caf\u00e9.json', 'schemas/CAFE\u0301'],
  ])('deleting %s with %s staying keeps the file', async (deleted, staying) => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(storage, [deleted, staying], []);
    // the file the deletion would remove, by its literal name
    const c = contractsFileOf(deleted).slice('schemas/'.length);
    await storage.writeText(`${SCHEMAS}/${c}`, 'contracts of the live schema');
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await storage.readText(`${SCHEMAS}/${c}`)).toBe('contracts of the live schema');
  });

  it('control: with the other schema of another name the file is removed', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(storage, ['schemas/a.json', 'schemas/b.json'], []);
    await storage.writeText(`${SCHEMAS}/a.contracts.json`, 'x');
    unwrap(await deleteSchema(storage, project, 'sch_0', at(T0)));
    expect(await names(storage)).toEqual([]);
  });

  it('the cleanup at open and the deletion agree on every pair: one rule', async () => {
    const files = [
      'schemas/a.json',
      'schemas/a',
      'schemas/A',
      'schemas/b.json',
      'schemas/a.contracts.json',
    ];
    const verdicts = new Set<boolean>();
    for (const deleted of files)
      for (const staying of files) {
        if (deleted === staying) continue;
        const c = contractsFileOf(deleted).slice('schemas/'.length);
        const viaDelete = new MemoryStorage();
        const project = await projectWith(viaDelete, [deleted, staying], []);
        await viaDelete.writeText(`${SCHEMAS}/${c}`, ORPHAN);
        unwrap(await deleteSchema(viaDelete, project, 'sch_0', at(T0)));

        const viaOpen = new MemoryStorage();
        await projectWith(viaOpen, [staying], []);
        await viaOpen.writeText(`${SCHEMAS}/${c}`, ORPHAN);
        unwrap(await openProject(viaOpen, DIR));

        const keptByDelete = (await names(viaDelete)).includes(c);
        verdicts.add(keptByDelete);
        expect([deleted, staying, keptByDelete]).toEqual([
          deleted,
          staying,
          (await names(viaOpen)).includes(c),
        ]);
      }
    expect([...verdicts].sort()).toEqual([false, true]);
  });
});

describe('deleteSchema looks inside the contracts file before it removes it (FR-8, FR-9, FR-12)', () => {
  const C = `${SCHEMAS}/b.contracts.json`;
  /** Schemas A (`sch_0`) and B (`sch_1`); the contracts file of the name of B holds `content`. */
  const setup = async (content: string) => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      ['schemas/a.json', 'schemas/b.json'],
      ['a.json', 'b.json'],
    );
    // a real schema file: one that does not say whose it is would stay next to the contracts of a live schema
    await storage.writeText(
      `${SCHEMAS}/b.json`,
      serializeSchema(emptySchema({ id: 'sch_1', name: 'S1', kind: 'architecture' })),
    );
    await storage.writeText(C, content);
    storage.log.length = 0;
    return { storage, project };
  };

  it('the contracts of a live schema under the name of the deleted one stay, read once', async () => {
    const { storage, project } = await setup(contractsText('sch_0'));
    unwrap(await deleteSchema(storage, project, 'sch_1', at(T0)));
    expect(storage.log.filter((c) => c.path === C).map((c) => c.op)).toEqual(['readBytes']);
    expect(
      storage.log.filter((c) => c.path === `${DIR}/project.json` && c.op === 'readText'),
    ).toHaveLength(1);
    expect(await storage.readText(C)).toBe(contractsText('sch_0'));
    expect(await names(storage)).toEqual(['a.json', 'b.contracts.json']);
  });

  it('a live schema another writer added counts, though the project in memory does not have it', async () => {
    const { storage, project } = await setup(contractsText('sch_0'));
    const stale = {
      ...project,
      manifest: { ...project.manifest, schemas: project.manifest.schemas.slice(1) },
    };
    unwrap(await deleteSchema(storage, stale, 'sch_1', at(T0)));
    expect(await storage.readText(C)).toBe(contractsText('sch_0'));
  });

  it('a live id with U+FFFD is the owner all the same', async () => {
    const { storage, project } = await setup(contractsText('sch_\uFFFD'));
    const schemas = project.manifest.schemas.map((e, i) =>
      i === 0 ? { ...e, id: 'sch_\uFFFD' } : e,
    );
    const renamed = { ...project, manifest: { ...project.manifest, schemas } };
    await storage.writeText(`${DIR}/project.json`, serializeProject(renamed.manifest));
    unwrap(await deleteSchema(storage, renamed, 'sch_1', at(T0)));
    expect(await storage.readText(C)).toBe(contractsText('sch_\uFFFD'));
  });

  it.each([
    ['of the deleted schema', contractsText('sch_1')],
    ['of a schema that is gone', ORPHAN],
    ['of an id that differs in case', contractsText('SCH_0')],
    ['that is not JSON', 'not json'],
    ['that is empty', ''],
    ['that is an array', `[${contractsText('sch_0')}]`],
    ['without schemaId', '{"edges":{}}'],
    ['with a number as schemaId', contractsText(5)],
    ['with an empty schemaId', contractsText('')],
    ['with U+FFFD in schemaId', contractsText('sch_\uFFFD')],
  ])('a file %s goes with the schema', async (_label, content) => {
    const { storage, project } = await setup(content);
    unwrap(await deleteSchema(storage, project, 'sch_1', at(T0)));
    expect(await names(storage)).toEqual(['a.json']);
  });

  it.each([
    ['sch_1', false],
    ['sch_0', true],
  ])('a file that cannot be read stays for the next open (schemaId %s)', async (id, kept) => {
    const { storage, project } = await setup(contractsText(id));
    storage.failOn('readBytes', C);
    const deleted = unwrap(await deleteSchema(storage, project, 'sch_1', at(T0)));
    expect(deleted.manifest.schemas.map((e) => e.id)).toEqual(['sch_0']);
    expect(await names(storage)).toEqual(['a.json', 'b.contracts.json']);
    unwrap(await openProject(storage, DIR));
    expect(await storage.exists(C)).toBe(kept);
  });

  it('a folder of that name keeps what is in it', async () => {
    const { storage, project } = await setup('x');
    await storage.remove(C);
    await storage.mkdir(C);
    await storage.writeText(`${C}/keep.txt`, 'keep');
    unwrap(await deleteSchema(storage, project, 'sch_1', at(T0)));
    unwrap(await openProject(storage, DIR));
    expect(await storage.readText(`${C}/keep.txt`)).toBe('keep');
  });
});

describe('renameSchema and the contracts file', () => {
  it('does not touch the contracts file: the file name stays, the file stays bound (FR-94)', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(storage, ['schemas/orders.json'], ['orders.contracts.json']);
    await storage.writeText(
      `${SCHEMAS}/orders.json`,
      serializeSchema(emptySchema({ id: 'sch_0', name: 'S0', kind: 'architecture' })),
    );
    await storage.writeText(`${SCHEMAS}/orders.contracts.json`, 'text of orders.contracts.json');
    storage.log.length = 0;
    const renamed = unwrap(await renameSchema(storage, project, 'sch_0', 'Invoices', at(T0)));
    expect(renamed.manifest.schemas[0]).toMatchObject({
      file: 'schemas/orders.json',
      name: 'Invoices',
    });
    expect(storage.log.filter((c) => c.path.endsWith('orders.contracts.json'))).toEqual([]);
    expect(await storage.readText(`${SCHEMAS}/orders.contracts.json`)).toBe(
      'text of orders.contracts.json',
    );
  });
});
