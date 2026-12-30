// @vitest-environment node
// The name a schema gets in the window when its file is taken and the folder cannot be listed, and the files of others
// under such names. Names are typed in; files are read past the application.
import { describe, expect, it } from 'vitest';
import { StorageError } from '@/storage/errors';
import { fileByOwnId, isNamedByOwnId } from '@/storage/projects/contracts-sweep';
import {
  SCHEMA_Q,
  Window,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  markOf,
  memoryWorld,
  ok,
  part,
  schemaOf,
  toJsonText,
  without,
} from './support';
import type { Seed, World } from './support';

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const TWO = 'schemas/x-2.json';
const TWO_CONTRACTS_PATH = 'schemas/x-2.contracts.json';
const OWN = 'schemas/x-sch-x.json';
const OWN_CONTRACTS_PATH = 'schemas/x-sch-x.contracts.json';
const SCHEMA_Y = 'sch_y';
const THIRD = toJsonText(schemaOf('sch_third', 'third', 'T'));
const THIRD_CONTRACTS = toJsonText(contractsOf('sch_third'));
const MARKS = '<<<<<<< ours\n{"id":"sch_x"}\n=======\n';

/** Another program puts Y in the place of the schema: its entry and both files. */
async function giveToY(world: World, seed: Seed = SCHEMA_X, schemaId = SCHEMA_Y): Promise<void> {
  await world.put(seed.file, toJsonText(schemaOf(schemaId, seed.name, 'of Y')));
  await world.put(
    seed.file.replace(/\.json$/, '.contracts.json'),
    toJsonText(contractsOf(schemaId, '/y')),
  );
  await world.edit((all) =>
    all.map((listedEntry) =>
      listedEntry.id === seed.id ? { id: schemaId, file: seed.file, name: seed.name } : listedEntry,
    ),
  );
}

function calls(world: World, one: Window) {
  return one.storage.log.map((call) => `${call.op} ${call.path.slice(world.dir.length + 1)}`);
}

function once(one: Window, op: 'list' | 'readBytes', ends: string) {
  one.storage.before({ op, ends, nth: 1 }, () => {
    throw new StorageError('io', `broken ${op}: ${ends}`, { path: ends });
  });
}

describe('S-2 the name X gets in the window by a save of Z', () => {
  it.each<[string, string, (world: World, one: Window) => Promise<unknown>]>([
    ['the folder is not read', OWN, async (_, one) => one.storage.break('list', 'schemas')],
    [
      'the folder is read, the x-2.json of another is not',
      OWN,
      async (world, one) => {
        await world.put(TWO, THIRD);
        one.storage.break('readBytes', TWO);
      },
    ],
    [
      'no x.json, the contracts path is that of Y, the folder is not read',
      OWN,
      async (world, one) => {
        await world.remove(SCHEMA_X.file);
        await world.put('schemas/x', toJsonText(schemaOf(SCHEMA_Y, 'x')));
        await world.edit((all) =>
          all.map((listedEntry) =>
            listedEntry.id === SCHEMA_Y ? { ...listedEntry, file: 'schemas/x' } : listedEntry,
          ),
        );
        one.storage.break('list', 'schemas');
      },
    ],
    ['everything is read', TWO, async () => {}],
    [
      'everything is read, x-2.json is of another',
      'schemas/x-3.json',
      (world) => world.put(TWO, THIRD),
    ],
    [
      'only the x-2.contracts.json of another is not read',
      'schemas/x-3.json',
      async (world, one) => {
        await world.put(TWO_CONTRACTS_PATH, THIRD_CONTRACTS);
        one.storage.break('readBytes', TWO_CONTRACTS_PATH);
      },
    ],
  ])('%s: %s', async (_label, name, arrange) => {
    const world = await memoryWorld();
    const one = await world.open();

    await giveToY(world);
    await arrange(world, one);
    const before = await world.snap();

    ok(await one.save(SCHEMA_Z.id, 'edit'));
    expect(one.fileOf(SCHEMA_X.id)).toBe(name);
    expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(without(await world.snap(), 'project.json', SCHEMA_Z.file)).toEqual(
      without(before, 'project.json', SCHEMA_Z.file),
    );
  });
});

it('S-3 the name is found without a call to the disk', async () => {
  const world = await memoryWorld();
  const one = await world.open();

  await giveToY(world);
  one.storage.break('list', 'schemas');
  ok(await one.rename(SCHEMA_Z.id, 'New'));
  expect(one.fileOf(SCHEMA_X.id)).toBe(OWN);
  expect(calls(world, one)).toEqual([
    'readBytes schemas/z.json',
    'readText project.json',
    'writeText schemas/z.json',
    'readText project.json',
    'list schemas',
    'writeText project.json',
  ]);
});

describe('S-4 a name of the id that another entry holds is not given', () => {
  it.each<[string, string, string]>([
    ['in project.json, in another case', 'schemas/X-SCH-X.json', 'disk'],
    ['in project.json, by the contracts file alone', 'schemas/x-sch-x', 'disk'],
    ['in the window alone', OWN, 'window'],
  ])('%s', async (_label, file, where) => {
    const world = await memoryWorld(
      where === 'window' ? [SCHEMA_X, { ...SCHEMA_Q, file }, SCHEMA_Z] : [SCHEMA_X, SCHEMA_Z],
    );
    const one = await world.open();

    await giveToY(world);

    if (where === 'window') {
      // its file is not there: only the entry of the window holds the name
      await world.remove(file);
      await world.remove(OWN_CONTRACTS_PATH);
      await world.edit((all) => all.filter((listedEntry) => listedEntry.id !== SCHEMA_Q.id));
    } else {
      await world.edit((all) => [...all, { id: SCHEMA_Q.id, file, name: 'q' }]);
    }

    one.storage.break('list', 'schemas');
    ok(await one.save(SCHEMA_Z.id, 'edit'));
    expect(one.fileOf(SCHEMA_X.id)).toBe('schemas/x-sch-x-2.json');
  });
});

describe('S-5 any stem and any id', () => {
  const lostNames = async (seeds: Seed[]) => {
    const world = await memoryWorld([...seeds, SCHEMA_Z]);
    const one = await world.open();

    for (const [i, seed] of seeds.entries()) {
      await giveToY(world, seed, `sch_y${i}`);
    }

    one.storage.break('list', 'schemas');
    ok(await one.save(SCHEMA_Z.id, 'edit'));

    return { world, one, names: seeds.map((seed) => one.fileOf(seed.id)!) };
  };

  const stem = (file: string) => file.slice('schemas/'.length, -'.json'.length);

  it.each([
    [
      `schemas/${'a'.repeat(60)}.json`,
      'sch_4y7vj81i',
      `schemas/${'a'.repeat(47)}-sch-4y7vj81i.json`,
    ],
    ['schemas/sub/x.json', 'Б/../ЖЖ', 'schemas/x-b-zhzh.json'],
  ])('%s, %s', async (file, id, name) => {
    const { names } = await lostNames([{ id, name: 'x', file }]);

    expect(names).toEqual([name]);
    expect(stem(name).length).toBeLessThanOrEqual(60);
  });

  it.each([
    ['one stem', 'schemas/x.json', 'schemas/sub/x.json'],
    ['two long stems', `schemas/${'a'.repeat(60)}.json`, `schemas/${'a'.repeat(59)}b.json`],
  ])(
    'two ids of 65 signs that begin alike, %s: two names, both are saved',
    async (_, firstFile, secondFile) => {
      const long = `sch_${'k'.repeat(60)}`;
      const seeds = [
        { id: `${long}1`, name: 'x', file: firstFile },
        { id: `${long}2`, name: 'x', file: secondFile },
      ];
      const { world, one, names } = await lostNames(seeds);

      expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(2);

      for (const name of names) {
        expect(stem(name).length).toBeLessThanOrEqual(60);
      }

      // the folder is still not read: each goes to its own name, and neither writes over the other
      ok(await one.save(seeds[0]!.id, 'first'));
      ok(await one.save(seeds[1]!.id, 'second'));
      ok(await one.save(seeds[0]!.id, 'first again'));
      expect(await world.markIn(seeds[0]!.id)).toBe('first again');
      expect(await world.markIn(seeds[1]!.id)).toBe('second');
      await world.healthy();
    },
  );

  it('the file of a like id that no entry knows lies under the name: it stays, the save goes on', async () => {
    const long = `sch_${'k'.repeat(60)}`;
    const { world, one, names } = await lostNames([
      { id: `${long}1`, name: 'x', file: SCHEMA_X.file },
    ]);
    const twin = toJsonText(schemaOf(`${long}2`, 'twin', 'T'));

    await world.put(names[0]!, twin);
    one.storage.mend();
    ok(await one.save(`${long}1`, 'mine'));
    expect(await world.get(names[0]!)).toBe(twin);
    expect(await world.markIn(`${long}1`)).toBe('mine');
  });

  it('forty failures in a row, each name taken by another: the name ends, stays short, nobody is written over', async () => {
    const world = await memoryWorld();
    const one = await world.open();

    await giveToY(world);
    one.storage.break('list', 'schemas');
    const laid = new Map<string, string>([[SCHEMA_X.file, await world.get(SCHEMA_X.file)]]);

    for (let i = 0; i < 40; i += 1) {
      ok(await one.save(SCHEMA_Z.id, `z${i}`));
      const file = one.fileOf(SCHEMA_X.id)!;

      expect(stem(file).length).toBeLessThanOrEqual(60);

      if (i === 0) {
        expect(file).toBe(OWN);
      }

      if (i === 1) {
        expect(file).toBe('schemas/x-sch-x-sch-x.json');
      }

      if (laid.has(file)) {
        continue;
      }

      laid.set(file, toJsonText(schemaOf(`sch_other${i}`, 'other', `${i}`)));
      await world.put(file, laid.get(file)!);
    }

    one.storage.mend();
    ok(await one.save(SCHEMA_X.id, 'mine'));

    for (const [file, content] of laid) {
      expect(await world.get(file)).toBe(content);
    }

    expect(await world.markIn(SCHEMA_X.id)).toBe('mine');
  });
});

it('S-12 Y itself is deleted and the folder is not read: X gets its own name, the files of Y go', async () => {
  const world = await memoryWorld();
  const { storage, project } = await world.open();

  await giveToY(world);
  const yEntry = { id: SCHEMA_Y, file: SCHEMA_X.file, name: 'x' };
  const schemas = [...project.manifest.schemas, yEntry];
  const one = new Window(storage, { ...project, manifest: { ...project.manifest, schemas } });

  one.storage.break('list', 'schemas');
  ok(await one.drop(SCHEMA_Y));
  expect(one.fileOf(SCHEMA_X.id)).toBe(OWN);
  expect((await world.places()).map(([id]) => id)).toEqual([SCHEMA_Z.id]);
  expect([await world.has(SCHEMA_X.file), await world.has(CONTRACTS_PATH_X)]).toEqual([
    false,
    false,
  ]);
});

describe('S-13, S-15 a deletion of X leaves the files of others', () => {
  interface DeletionCase {
    file: string;
    contracts: string;
    isErased: boolean;
  }

  it.each<[string, DeletionCase]>([
    [
      'S-13 under the name of its id',
      { file: OWN, contracts: OWN_CONTRACTS_PATH, isErased: false },
    ],
    [
      'S-15 under x-2.json, project.json is erased',
      { file: TWO, contracts: TWO_CONTRACTS_PATH, isErased: true },
    ],
  ])('%s', async (_label, { file, contracts, isErased }) => {
    const world = await memoryWorld();
    const one = await world.open();

    await giveToY(world);
    await world.put(file, THIRD);
    await world.put(contracts, THIRD_CONTRACTS);
    once(one, 'list', 'schemas');
    ok(await one.rename(SCHEMA_Z.id, 'New'));
    expect(one.fileOf(SCHEMA_X.id)).toBe(OWN);

    if (isErased) {
      await world.remove('project.json');
    }

    const names = [file, contracts, SCHEMA_X.file, CONTRACTS_PATH_X];
    const before = part(await world.snap(), names);

    ok(await one.drop(SCHEMA_X.id));
    expect(one.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(part(await world.snap(), names)).toEqual(before);
  });
});

describe('S-14 one more write of the list gives X no file of another', () => {
  interface TroubleCase {
    content: string;
    trouble: 'list' | 'readBytes';
    act: 'saves' | 'deletes';
  }

  it.each<[string, TroubleCase]>([
    ['merge marks', { content: MARKS, trouble: 'list', act: 'saves' }],
    ['a third schema', { content: THIRD, trouble: 'readBytes', act: 'saves' }],
    ['a third schema', { content: THIRD, trouble: 'readBytes', act: 'deletes' }],
  ])('x-2.json has %s: %#', async (_label, { content, trouble, act }) => {
    const world = await memoryWorld();
    const one = await world.open();

    await giveToY(world);
    await world.put(TWO, content);
    once(one, trouble, trouble === 'list' ? 'schemas' : TWO);
    ok(await one.rename(SCHEMA_Z.id, 'New'));
    once(one, 'readBytes', one.fileOf(SCHEMA_X.id)!);
    ok(await one.rename(SCHEMA_Z.id, 'Newer'));
    one.storage.forget();
    const yours = part(await world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X]);

    if (act === 'saves') {
      ok(await one.save(SCHEMA_X.id, 'mine'));
    } else {
      ok(await one.drop(SCHEMA_X.id));
    }

    expect(await world.get(TWO)).toBe(content);
    expect(part(await world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X])).toEqual(yours);

    if (act === 'saves') {
      expect(await world.markIn(SCHEMA_X.id)).toBe('mine');
    } else {
      expect(one.fileOf(SCHEMA_X.id)).toBeUndefined();
    }

    await world.healthy();
  });
});

describe('every run of a save answers for itself (G-18)', () => {
  const NEW = 'schemas/new.json';
  const point = (world: World) =>
    world.edit((all) => [
      ...all.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id),
      { id: SCHEMA_X.id, file: NEW, name: 'x' },
    ]);

  it.each<[string, (world: World) => Promise<unknown>, boolean]>([
    [
      'x.json is erased, X moves to its file under another name',
      (world) => world.remove(SCHEMA_X.file),
      true,
    ],
    [
      'the entry and x.json are gone, the entry comes back with a file under another name',
      async (world) => {
        await world.edit((all) => all.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));
        await world.remove(SCHEMA_X.file);
      },
      true,
    ],
    ['x.json is erased, no file under the new name', (world) => world.remove(SCHEMA_X.file), false],
    ['x.json is there, no file under the new name', async () => {}, false],
  ])('%s', async (_label, arrange, isThere) => {
    const world = await memoryWorld();
    const one = await world.open();

    await arrange(world);
    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      if (isThere) {
        await world.put(NEW, toJsonText(schemaOf(SCHEMA_X.id, 'x')));
      }

      await point(world);
    });
    const result = await one.save(SCHEMA_X.id, 'edit');

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result).not.toHaveProperty('isLost');

    // the file of the second run was there: the first run's word is not repeated
    if (isThere) {
      expect(result).not.toHaveProperty('restored');
    } else {
      expect(result).toMatchObject({ restored: [SCHEMA_X.id] });
    }

    expect(markOf(JSON.parse(await world.get(NEW)) as never)).toBe('edit');
    expect(await world.has(SCHEMA_X.file)).toBe(false);
  });

  it('the write of x.json is refused: no word of a file put there, the next save names X', async () => {
    const world = await memoryWorld();
    const one = await world.open();

    await world.remove(SCHEMA_X.file);
    one.storage.break('writeText', SCHEMA_X.file);
    const result = await one.save(SCHEMA_X.id, 'edit');

    expect(result).toMatchObject({ ok: false, error: { code: 'io' } });

    for (const sign of ['isSchemaLost', 'isSchemaWritten', 'hasSchemaMoved']) {
      expect(result).not.toHaveProperty(`error.${sign}`);
    }

    one.storage.mend();
    const next = await one.save(SCHEMA_X.id, 'edit');

    expect(next).toMatchObject({ ok: true, restored: [SCHEMA_X.id] });
    expect(next).not.toHaveProperty('isLost');
    const last = await one.save(SCHEMA_X.id, 'more');

    expect(Object.keys(last).sort()).toEqual(['ok', 'value']);
  });
});

describe('AC-10 what lies under a name of the id is not taken for the file of X', () => {
  const OF_X = {
    sheet: toJsonText(schemaOf(SCHEMA_X.id, 'x', 'before')),
    doc: toJsonText(contractsOf(SCHEMA_X.id)),
  };
  const SHEETS = { none: null, own: OF_X.sheet, third: THIRD, marks: MARKS, empty: '' };
  const DOCS = { none: null, own: OF_X.doc, third: THIRD_CONTRACTS, marks: MARKS };
  const ACTS = ['drop', 'save', 'rename Z, drop', 'rename Z, save'] as const;

  type Row = [keyof typeof SHEETS, keyof typeof DOCS, boolean, (typeof ACTS)[number]];
  const mine = (kind: string) => kind === 'own' || kind === 'none';
  // a save without project.json goes to the file the window names, whoever lies there: a named limit
  const isBeyondLimit = ([sheet, , isErased, act]: Row) =>
    isErased && act.endsWith('save') && !mine(sheet);
  const everyRow = (Object.keys(SHEETS) as Row[0][]).flatMap((sheet) =>
    (Object.keys(DOCS) as Row[1][]).flatMap((doc) => rowsOf(sheet, doc)),
  );
  const rows: Row[] = everyRow.filter((row) => !isBeyondLimit(row));

  function rowsOf(sheet: Row[0], doc: Row[1]): Row[] {
    return [false, true].flatMap((isErased) => ACTS.map((act): Row => [sheet, doc, isErased, act]));
  }

  /** X lost its place to Y and is called by its id in the window, whatever lies there. */
  const named = async (lying: Record<string, string>) => {
    const world = await memoryWorld();
    const one = await world.open();

    await giveToY(world);

    for (const [file, content] of Object.entries(lying)) {
      await world.put(file, content);
    }

    once(one, 'list', 'schemas');
    ok(await one.rename(SCHEMA_Z.id, 'New'));
    expect(one.fileOf(SCHEMA_X.id)).toBe(OWN);

    return { world, one };
  };

  /** The files of the row lie under the name of X, and the window has done its act. */
  async function acted([sheet, doc, isErased, act]: Row) {
    const lying: Record<string, string> = {};

    if (SHEETS[sheet] !== null) {
      lying[OWN] = SHEETS[sheet];
    }

    if (DOCS[doc] !== null) {
      lying[OWN_CONTRACTS_PATH] = DOCS[doc];
    }

    const { world, one } = await named(lying);
    const yours = part(await world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X]);

    if (isErased) {
      await world.remove('project.json');
    }

    if (act.startsWith('rename Z')) {
      ok(await one.rename(SCHEMA_Z.id, 'Newer'));
    }

    const file = one.fileOf(SCHEMA_X.id);

    if (act.endsWith('save')) {
      ok(await one.save(SCHEMA_X.id, 'mine'));
    } else {
      ok(await one.drop(SCHEMA_X.id));
    }

    return { world, one, lying, yours, file };
  }

  it.each(rows)('sheet: %s, contracts: %s, project.json erased: %s, %s', async (...row) => {
    const [sheet, doc, , act] = row;
    const { world, lying, yours, file } = await acted(row);

    if (!mine(sheet)) {
      expect(await world.get(OWN)).toBe(lying[OWN]);
    }

    if (!mine(doc)) {
      expect(await world.get(OWN_CONTRACTS_PATH)).toBe(lying[OWN_CONTRACTS_PATH]);
    }

    expect(part(await world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X])).toEqual(yours);

    if (act.endsWith('save')) {
      expect(await world.markIn(SCHEMA_X.id)).toBe('mine');

      return;
    }

    // its own files go with it, while it has that name
    expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();

    if (mine(sheet)) {
      expect(await world.has(OWN)).toBe(false);
    }

    if (mine(doc) && file === OWN) {
      expect(await world.has(OWN_CONTRACTS_PATH)).toBe(false);
    }
  });

  // the first 50 signs of the id are in the name; a hyphen at the cut is dropped. Names counted by hand.
  const keyOfLength = (count: number) => 'k'.repeat(count);

  interface Waiting {
    held: number;
    stem: string;
    file: string;
    doc: string;
    there: string;
    thereDoc: string;
  }

  /** The path of X is given to Y, `held` names are taken, and the window has looked for the name of X. */
  async function waiting(id: string, { held, stem, file, doc, there, thereDoc }: Waiting) {
    const seed = { id, name: 'x', file: SCHEMA_X.file };
    const world = await memoryWorld([seed, SCHEMA_Z]);
    const one = await world.open();

    await giveToY(world, seed);
    const others = [`schemas/${stem}.json`, `schemas/${stem}-2.json`].slice(0, held);

    await world.edit((all) => [
      ...all,
      ...others.map((other, i) => ({ id: `sch_h${i}`, file: other, name: `h${i}` })),
    ]);
    await world.put(file, there);
    await world.put(doc, thereDoc);
    once(one, 'list', 'schemas');
    ok(await one.rename(SCHEMA_Z.id, 'New'));

    return { world, one };
  }

  it.each<[string, string, string]>([
    ['the 50th sign is a hyphen', `${keyOfLength(49)}_zzz`, `x-${keyOfLength(49)}`],
    ['the 51st sign is a hyphen', `${keyOfLength(50)}_zzz`, `x-${keyOfLength(50)}`],
    ['the 49th sign is a hyphen', `${keyOfLength(48)}_zzz`, `x-${keyOfLength(48)}-z`],
    ['50 signs', keyOfLength(50), `x-${keyOfLength(50)}`],
    ['51 signs', keyOfLength(51), `x-${keyOfLength(50)}`],
    ['a short id', 'sch_q9', 'x-sch-q9'],
  ])('%s: the name, with -2 and -3 too, is known for one of the id', async (_, id, stem) => {
    for (const [held, last] of [
      [0, ''],
      [1, '-2'],
      [2, '-3'],
    ] as const) {
      const file = `schemas/${stem}${last}.json`;
      const doc = `schemas/${stem}${last}.contracts.json`;

      expect(`${stem}${last}`.length).toBeLessThanOrEqual(60);

      for (const [there, thereDoc, isKept] of [
        [THIRD, THIRD_CONTRACTS, true],
        [MARKS, MARKS, true],
        [toJsonText(schemaOf(id, 'x', 'own')), toJsonText(contractsOf(id)), false],
      ] as const) {
        const { world, one } = await waiting(id, { held, stem, file, doc, there, thereDoc });

        expect(one.fileOf(id)).toBe(file);

        // the file is not read: the entry waits
        once(one, 'readBytes', file);
        ok(await one.rename(SCHEMA_Z.id, 'Newer'));
        expect(one.fileOf(id)).toBe(file);
        expect(await world.fileOf(id)).toBeUndefined();

        // project.json is erased, the schema is deleted
        const lone = new Window(one.storage, one.project);
        const projectJson = await world.get('project.json');

        await world.remove('project.json');
        ok(await lone.drop(id));
        expect([await world.has(file), await world.has(doc)]).toEqual([isKept, isKept]);
        await world.put('project.json', projectJson);
        await world.put(file, there);
        await world.put(doc, thereDoc);

        // the file is read: only an own one brings the entry back
        ok(await one.rename(SCHEMA_Z.id, 'Newest'));
        expect(await world.fileOf(id)).toBe(isKept ? undefined : file);

        if (isKept) {
          expect(one.fileOf(id)).not.toBe(file);
        }

        expect([await world.get(file), await world.get(doc)]).toEqual([there, thereDoc]);
      }
    }
  });
});

describe('AC-10 a former name with nothing before the id, or with hyphens in front', () => {
  it.each<[string, string]>([
    ['schemas/-.json', 'schema-sch-x'],
    ['schemas/.json', 'schema-sch-x'],
    [`schemas/${'-'.repeat(60)}.json`, 'schema-sch-x'],
    ['schemas/--x.json', 'x-sch-x'],
  ])('%s: the files of others under %s stay', async (former, stem) => {
    const [file, doc] = [`schemas/${stem}.json`, `schemas/${stem}.contracts.json`];

    for (const [there, thereDoc] of [
      [MARKS, MARKS],
      [THIRD, THIRD_CONTRACTS],
    ] as const) {
      for (const act of ['rename Z, save', 'rename Z, drop', 'drop without project.json']) {
        const seed = { ...SCHEMA_X, file: former };
        const world = await memoryWorld([seed, SCHEMA_Z]);
        const one = await world.open();

        await giveToY(world, seed);
        await world.put(file, there);
        await world.put(doc, thereDoc);
        once(one, 'list', 'schemas');
        ok(await one.rename(SCHEMA_Z.id, 'New'));
        expect(one.fileOf(SCHEMA_X.id)).toBe(file);

        if (act.startsWith('rename Z')) {
          ok(await one.rename(SCHEMA_Z.id, 'Newer'));
          expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
        } else {
          await world.remove('project.json');
        }

        if (act.endsWith('save')) {
          ok(await one.save(SCHEMA_X.id, 'mine'));
        } else {
          ok(await one.drop(SCHEMA_X.id));
        }

        expect([await world.get(file), await world.get(doc)], act).toEqual([there, thereDoc]);

        if (act.endsWith('save')) {
          expect(await world.markIn(SCHEMA_X.id)).toBe('mine');
        } else {
          expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
        }
      }
    }
  });
});

describe('every name made from the id is known for one', () => {
  const keyOfLength = (count: number) => 'k'.repeat(count);
  // what the id leaves in the name, typed in by hand
  const IDS: [string, string][] = [
    ['sch_x', 'sch-x'],
    ['sch_4y7vj81i', 'sch-4y7vj81i'],
    ['sch_AbC', 'sch-abc'],
    ['CON', 'con'],
    ['2', '2'],
    ['x-2', 'x-2'],
    ['模式', 'schema'],
    ['---', 'schema'],
    ['', 'schema'],
    ['Б/../ЖЖ', 'b-zhzh'],
    ['a.b*c(d)[e]$', 'a-b-c-d-e'],
    [keyOfLength(49), keyOfLength(49)],
    [keyOfLength(50), keyOfLength(50)],
    [keyOfLength(51), keyOfLength(50)],
    [`${keyOfLength(48)}_zzz`, `${keyOfLength(48)}-z`],
    [`${keyOfLength(49)}_zzz`, keyOfLength(49)],
    [`${keyOfLength(50)}_zzz`, keyOfLength(50)],
    [keyOfLength(200), keyOfLength(50)],
  ];
  const STEMS = [
    ...['x', 'X', '', '-', '--x', 'x-', 'x--', '-x-', 'con', 'NUL', '2', 'x-2', 'x-sch-x', 'sch-x'],
    ...['模式', 'x y', 'x.y', '.x', '- -', 'a\nb', '-'.repeat(60), 'a'.repeat(60)],
    ...[`${'-'.repeat(59)}a`, `a${'-'.repeat(80)}`, `${'a-'.repeat(40)}`, 'a'.repeat(200)],
  ];

  it.each(IDS)('id %j: every stem, four names in a row', (id, part) => {
    const ends = ['', '-2', '-3', '-4'];

    for (const stem of STEMS) {
      for (const folder of ['schemas', 'schemas/sub']) {
        const entry = { id, file: `${folder}/${stem}.json` };
        const held: { file: string }[] = [entry];

        for (const end of ends) {
          const file = fileByOwnId(entry, held);
          const label = `${JSON.stringify(entry.file)} -> ${JSON.stringify(file)}`;
          const name = file.slice('schemas/'.length, -'.json'.length);

          expect(isNamedByOwnId({ id, file }), label).toBe(true);
          expect(name.endsWith(`-${part}${end}`), label).toBe(true);
          expect(name.length, label).toBeLessThanOrEqual(60);
          expect(name, label).not.toMatch(/^-/);
          expect(held.map((listedEntry) => listedEntry.file.toLowerCase())).not.toContain(
            file.toLowerCase(),
          );
          held.push({ file });
        }
      }
    }
  });

  it.each<[string, string]>([
    ['orders', 'schemas/orders.json'],
    ['orders', 'schemas/orders-2.json'],
    ['sch_x', 'schemas/x.json'],
    ['sch_x', 'schemas/x-2.json'],
    ['sch_x', 'schemas/x-sch-xy.json'],
    ['sch_x', 'schemas/x-sch-x-a.json'],
  ])('id %s, %s: an ordinary name', (id, file) => {
    expect(isNamedByOwnId({ id, file })).toBe(false);
  });
});

describe('a schema that lawfully lives under the name of its id', () => {
  const OWN_SEED: Seed = { id: SCHEMA_X.id, name: 'x', file: OWN };
  const run = async (seed: Seed, act: (one: Window) => Promise<unknown>, isErased = false) => {
    const world = await memoryWorld([seed, SCHEMA_Z]);
    const one = await world.open();

    if (isErased) {
      await world.remove('project.json');
    }

    one.storage.log = [];
    ok((await act(one)) as never);
    const swap = (text: string) => text.replaceAll('x-sch-x', 'x');
    const files = Object.entries(await world.snap()).map(([key, content]) => [
      swap(key),
      swap(content),
    ]);

    return { world, seen: { calls: calls(world, one).map(swap), files } };
  };

  it.each<[string, (one: Window) => Promise<unknown>]>([
    ['deletion', (one) => one.drop(SCHEMA_X.id)],
    ['rename', (one) => one.rename(SCHEMA_X.id, 'New')],
    ['save of the sheet', (one) => one.save(SCHEMA_X.id, 'edit')],
    ['save of the contracts', (one) => one.contracts(SCHEMA_X.id, '/new')],
    ['rename of Z', (one) => one.rename(SCHEMA_Z.id, 'New')],
  ])('%s: the calls and the disk are those of x.json', async (_, act) => {
    for (const isErased of [false, true]) {
      expect((await run(OWN_SEED, act, isErased)).seen).toEqual(
        (await run(SCHEMA_X, act, isErased)).seen,
      );
    }
  });

  it.each([false, true])('project.json erased: %s, both its files go', async (isErased) => {
    const { world } = await run(OWN_SEED, (one) => one.drop(SCHEMA_X.id), isErased);

    expect(await world.names()).toEqual(['z.contracts.json', 'z.json']);
  });
});

describe.each<[string, Seed]>([
  ['x.json', SCHEMA_X],
  ['orders.json of the id orders', { id: 'orders', name: 'orders', file: 'schemas/orders.json' }],
])('an ordinary name is judged as before: %s', (_name, seed) => {
  const doc = seed.file.replace(/\.json$/, '.contracts.json');

  it.each<[string, string, boolean]>([
    ['merge marks', MARKS, false],
    ['a file that is not read', toJsonText(schemaOf(seed.id, 'x')), true],
  ])('%s: the entry comes back', async (_, content, isBroken) => {
    const world = await memoryWorld([seed, SCHEMA_Z]);
    const one = await world.open();

    await world.edit((all) => all.filter((listedEntry) => listedEntry.id !== seed.id));
    await world.put(seed.file, content);

    if (isBroken) {
      once(one, 'readBytes', seed.file);
    }

    ok(await one.rename(SCHEMA_Z.id, 'New'));
    expect(await world.fileOf(seed.id)).toBe(seed.file);
    expect(await world.get(seed.file)).toBe(content);
  });

  it.each([false, true])(
    'project.json erased: %s, a deletion removes the damaged files',
    async (isErased) => {
      const world = await memoryWorld([seed, SCHEMA_Z]);
      const one = await world.open();

      await world.put(seed.file, MARKS);
      await world.put(doc, MARKS);

      if (isErased) {
        await world.remove('project.json');
      }

      ok(await one.drop(seed.id));
      expect([await world.has(seed.file), await world.has(doc)]).toEqual([false, false]);
    },
  );
});
