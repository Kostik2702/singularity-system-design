// @vitest-environment node
// SSD-877 (tester), scenarios S-2 to S-5 and S-12 to S-15: the name a schema gets in the window when its file is taken
// and the folder cannot be looked through, and the files of others under such names. The names are typed in from the
// ticket; the files are read past the application.
import { describe, expect, it } from 'vitest';
import { StorageError } from '../../../src/storage/errors';
import { fileByOwnId, namedByOwnId } from '../../../src/storage/projects/contracts-sweep';
import {
  Q,
  Window,
  X,
  Z,
  contractsOf,
  markOf,
  memoryWorld,
  ok,
  part,
  schemaOf,
  text,
  without,
} from './support';
import type { Seed, World } from './support';

const XC = 'schemas/x.contracts.json';
const TWO = 'schemas/x-2.json';
const TWO_C = 'schemas/x-2.contracts.json';
const OWN = 'schemas/x-sch-x.json';
const OWN_C = 'schemas/x-sch-x.contracts.json';
const Y = 'sch_y';
const THIRD = text(schemaOf('sch_third', 'third', 'T'));
const THIRD_C = text(contractsOf('sch_third'));
const MARKS = '<<<<<<< ours\n{"id":"sch_x"}\n=======\n';

/** Another program puts Y in the place of the schema: its entry and both files. */
async function giveToY(w: World, seed: Seed = X, y = Y): Promise<void> {
  await w.put(seed.file, text(schemaOf(y, seed.name, 'of Y')));
  await w.put(seed.file.replace(/\.json$/, '.contracts.json'), text(contractsOf(y, '/y')));
  await w.edit((all) =>
    all.map((e) => (e.id === seed.id ? { id: y, file: seed.file, name: seed.name } : e)),
  );
}

const calls = (w: World, one: Window) =>
  one.st.log.map((c) => `${c.op} ${c.path.slice(w.dir.length + 1)}`);
const once = (one: Window, op: 'list' | 'readBytes', ends: string) =>
  one.st.before(op, ends, 1, () => {
    throw new StorageError('io', `broken ${op}: ${ends}`, { path: ends });
  });

describe('S-2 the name X gets in the window by a save of Z', () => {
  it.each<[string, string, (w: World, one: Window) => Promise<unknown>]>([
    ['the folder is not read', OWN, async (_w, one) => one.st.break('list', 'schemas')],
    [
      'the folder is read, the x-2.json of another is not',
      OWN,
      async (w, one) => {
        await w.put(TWO, THIRD);
        one.st.break('readBytes', TWO);
      },
    ],
    [
      'no x.json, the contracts path is that of Y, the folder is not read',
      OWN,
      async (w, one) => {
        await w.remove(X.file);
        await w.put('schemas/x', text(schemaOf(Y, 'x')));
        await w.edit((all) => all.map((e) => (e.id === Y ? { ...e, file: 'schemas/x' } : e)));
        one.st.break('list', 'schemas');
      },
    ],
    ['everything is read', TWO, async () => {}],
    ['everything is read, x-2.json is of another', 'schemas/x-3.json', (w) => w.put(TWO, THIRD)],
    [
      'only the x-2.contracts.json of another is not read',
      'schemas/x-3.json',
      async (w, one) => {
        await w.put(TWO_C, THIRD_C);
        one.st.break('readBytes', TWO_C);
      },
    ],
  ])('%s: %s', async (_label, name, arrange) => {
    const w = await memoryWorld();
    const one = await w.open();

    await giveToY(w);
    await arrange(w, one);
    const before = await w.snap();

    ok(await one.save(Z.id, 'edit'));
    expect(one.fileOf(X.id)).toBe(name);
    expect(await w.fileOf(X.id)).toBeUndefined();
    expect(without(await w.snap(), 'project.json', Z.file)).toEqual(
      without(before, 'project.json', Z.file),
    );
  });
});

it('S-3 the name is found without a call to the disk', async () => {
  const w = await memoryWorld();
  const one = await w.open();

  await giveToY(w);
  one.st.break('list', 'schemas');
  ok(await one.rename(Z.id, 'New'));
  expect(one.fileOf(X.id)).toBe(OWN);
  expect(calls(w, one)).toEqual([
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
    const w = await memoryWorld(where === 'window' ? [X, { ...Q, file }, Z] : [X, Z]);
    const one = await w.open();

    await giveToY(w);

    if (where === 'window') {
      // its file is not there: only the entry of the window holds the name
      await w.remove(file);
      await w.remove(OWN_C);
      await w.edit((all) => all.filter((e) => e.id !== Q.id));
    } else {
      await w.edit((all) => [...all, { id: Q.id, file, name: 'q' }]);
    }

    one.st.break('list', 'schemas');
    ok(await one.save(Z.id, 'edit'));
    expect(one.fileOf(X.id)).toBe('schemas/x-sch-x-2.json');
  });
});

describe('S-5 any stem and any id', () => {
  const lostNames = async (seeds: Seed[]) => {
    const w = await memoryWorld([...seeds, Z]);
    const one = await w.open();

    for (const [i, seed] of seeds.entries()) {
      await giveToY(w, seed, `sch_y${i}`);
    }

    one.st.break('list', 'schemas');
    ok(await one.save(Z.id, 'edit'));

    return { w, one, names: seeds.map((seed) => one.fileOf(seed.id)!) };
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
  ])('two ids of 65 signs that begin alike, %s: two names, both are saved', async (_l, f1, f2) => {
    const long = `sch_${'k'.repeat(60)}`;
    const seeds = [
      { id: `${long}1`, name: 'x', file: f1 },
      { id: `${long}2`, name: 'x', file: f2 },
    ];
    const { w, one, names } = await lostNames(seeds);

    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(2);

    for (const name of names) {
      expect(stem(name).length).toBeLessThanOrEqual(60);
    }

    // the folder is still not read: each goes to its own name, and neither writes over the other
    ok(await one.save(seeds[0]!.id, 'first'));
    ok(await one.save(seeds[1]!.id, 'second'));
    ok(await one.save(seeds[0]!.id, 'first again'));
    expect(await w.markIn(seeds[0]!.id)).toBe('first again');
    expect(await w.markIn(seeds[1]!.id)).toBe('second');
    await w.healthy();
  });

  it('the file of a like id that no entry knows lies under the name: it stays, the save goes on', async () => {
    const long = `sch_${'k'.repeat(60)}`;
    const { w, one, names } = await lostNames([{ id: `${long}1`, name: 'x', file: X.file }]);
    const twin = text(schemaOf(`${long}2`, 'twin', 'T'));

    await w.put(names[0]!, twin);
    one.st.mend();
    ok(await one.save(`${long}1`, 'mine'));
    expect(await w.get(names[0]!)).toBe(twin);
    expect(await w.markIn(`${long}1`)).toBe('mine');
  });

  it('forty failures in a row, each name taken by another: the name ends, stays short, nobody is written over', async () => {
    const w = await memoryWorld();
    const one = await w.open();

    await giveToY(w);
    one.st.break('list', 'schemas');
    const laid = new Map<string, string>([[X.file, await w.get(X.file)]]);

    for (let i = 0; i < 40; i += 1) {
      ok(await one.save(Z.id, `z${i}`));
      const file = one.fileOf(X.id)!;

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

      laid.set(file, text(schemaOf(`sch_other${i}`, 'other', `${i}`)));
      await w.put(file, laid.get(file)!);
    }

    one.st.mend();
    ok(await one.save(X.id, 'mine'));

    for (const [file, content] of laid) {
      expect(await w.get(file)).toBe(content);
    }

    expect(await w.markIn(X.id)).toBe('mine');
  });
});

it('S-12 Y itself is deleted and the folder is not read: X gets its own name, the files of Y go', async () => {
  const w = await memoryWorld();
  const { st, project } = await w.open();

  await giveToY(w);
  const yEntry = { id: Y, file: X.file, name: 'x' };
  const schemas = [...project.manifest.schemas, yEntry];
  const one = new Window(st, { ...project, manifest: { ...project.manifest, schemas } });

  one.st.break('list', 'schemas');
  ok(await one.drop(Y));
  expect(one.fileOf(X.id)).toBe(OWN);
  expect((await w.places()).map(([id]) => id)).toEqual([Z.id]);
  expect([await w.has(X.file), await w.has(XC)]).toEqual([false, false]);
});

describe('S-13, S-15 a deletion of X leaves the files of others', () => {
  it.each<[string, string, string, boolean]>([
    ['S-13 under the name of its id', OWN, OWN_C, false],
    ['S-15 under x-2.json, project.json is erased', TWO, TWO_C, true],
  ])('%s', async (_label, file, contracts, erased) => {
    const w = await memoryWorld();
    const one = await w.open();

    await giveToY(w);
    await w.put(file, THIRD);
    await w.put(contracts, THIRD_C);
    once(one, 'list', 'schemas');
    ok(await one.rename(Z.id, 'New'));
    expect(one.fileOf(X.id)).toBe(OWN);

    if (erased) {
      await w.remove('project.json');
    }

    const names = [file, contracts, X.file, XC];
    const before = part(await w.snap(), names);

    ok(await one.drop(X.id));
    expect(one.fileOf(X.id)).toBeUndefined();
    expect(part(await w.snap(), names)).toEqual(before);
  });
});

describe('S-14 one more write of the list gives X no file of another', () => {
  it.each<[string, string, 'list' | 'readBytes', 'saves' | 'deletes']>([
    ['merge marks', MARKS, 'list', 'saves'],
    ['a third schema', THIRD, 'readBytes', 'saves'],
    ['a third schema', THIRD, 'readBytes', 'deletes'],
  ])('x-2.json has %s: %#', async (_label, content, trouble, act) => {
    const w = await memoryWorld();
    const one = await w.open();

    await giveToY(w);
    await w.put(TWO, content);
    once(one, trouble, trouble === 'list' ? 'schemas' : TWO);
    ok(await one.rename(Z.id, 'New'));
    once(one, 'readBytes', one.fileOf(X.id)!);
    ok(await one.rename(Z.id, 'Newer'));
    one.st.forget();
    const yours = part(await w.snap(), [X.file, XC]);

    if (act === 'saves') {
      ok(await one.save(X.id, 'mine'));
    } else {
      ok(await one.drop(X.id));
    }

    expect(await w.get(TWO)).toBe(content);
    expect(part(await w.snap(), [X.file, XC])).toEqual(yours);

    if (act === 'saves') {
      expect(await w.markIn(X.id)).toBe('mine');
    } else {
      expect(one.fileOf(X.id)).toBeUndefined();
    }

    await w.healthy();
  });
});

describe('every run of a save answers for itself (G-18)', () => {
  const NEW = 'schemas/new.json';
  const point = (w: World) =>
    w.edit((all) => [...all.filter((e) => e.id !== X.id), { id: X.id, file: NEW, name: 'x' }]);

  it.each<[string, (w: World) => Promise<unknown>, boolean]>([
    ['x.json is erased, X moves to its file under another name', (w) => w.remove(X.file), true],
    [
      'the entry and x.json are gone, the entry comes back with a file under another name',
      async (w) => {
        await w.edit((all) => all.filter((e) => e.id !== X.id));
        await w.remove(X.file);
      },
      true,
    ],
    ['x.json is erased, no file under the new name', (w) => w.remove(X.file), false],
    ['x.json is there, no file under the new name', async () => {}, false],
  ])('%s', async (_label, arrange, there) => {
    const w = await memoryWorld();
    const one = await w.open();

    await arrange(w);
    one.st.before('readText', 'project.json', 2, async () => {
      if (there) {
        await w.put(NEW, text(schemaOf(X.id, 'x')));
      }

      await point(w);
    });
    const r = await one.save(X.id, 'edit');

    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r).not.toHaveProperty('lost');

    // the file of the second run was there: the first run's word is not repeated
    if (there) {
      expect(r).not.toHaveProperty('restored');
    } else {
      expect(r).toMatchObject({ restored: [X.id] });
    }

    expect(markOf(JSON.parse(await w.get(NEW)) as never)).toBe('edit');
    expect(await w.has(X.file)).toBe(false);
  });

  it('the write of x.json is refused: no word of a file put there, the next save names X', async () => {
    const w = await memoryWorld();
    const one = await w.open();

    await w.remove(X.file);
    one.st.break('writeText', X.file);
    const r = await one.save(X.id, 'edit');

    expect(r).toMatchObject({ ok: false, error: { code: 'io' } });

    for (const sign of ['schemaLost', 'schemaWritten', 'schemaMoved']) {
      expect(r).not.toHaveProperty(`error.${sign}`);
    }

    one.st.mend();
    const next = await one.save(X.id, 'edit');

    expect(next).toMatchObject({ ok: true, restored: [X.id] });
    expect(next).not.toHaveProperty('lost');
    const last = await one.save(X.id, 'more');

    expect(Object.keys(last).sort()).toEqual(['ok', 'value']);
  });
});

describe('AC-10 what lies under a name of the id is not taken for the file of X', () => {
  const OF_X = { sheet: text(schemaOf(X.id, 'x', 'before')), doc: text(contractsOf(X.id)) };
  const SHEETS = { none: null, own: OF_X.sheet, third: THIRD, marks: MARKS, empty: '' };
  const DOCS = { none: null, own: OF_X.doc, third: THIRD_C, marks: MARKS };
  const ACTS = ['drop', 'save', 'rename Z, drop', 'rename Z, save'] as const;

  type Row = [keyof typeof SHEETS, keyof typeof DOCS, boolean, (typeof ACTS)[number]];
  const mine = (kind: string) => kind === 'own' || kind === 'none';
  const rows: Row[] = [];

  for (const sheet of Object.keys(SHEETS) as Row[0][]) {
    for (const doc of Object.keys(DOCS) as Row[1][]) {
      for (const erased of [false, true]) {
        for (const act of ACTS) {
          // a save without project.json goes to the file the window names, whoever lies there: a limit of R-23
          if (erased && act.endsWith('save') && !mine(sheet)) {
            continue;
          }

          rows.push([sheet, doc, erased, act]);
        }
      }
    }
  }

  /** X lost its place to Y and is called by its id in the window, whatever lies there. */
  const named = async (lying: Record<string, string>) => {
    const w = await memoryWorld();
    const one = await w.open();

    await giveToY(w);

    for (const [file, content] of Object.entries(lying)) {
      await w.put(file, content);
    }

    once(one, 'list', 'schemas');
    ok(await one.rename(Z.id, 'New'));
    expect(one.fileOf(X.id)).toBe(OWN);

    return { w, one };
  };

  it.each(rows)('sheet: %s, contracts: %s, project.json erased: %s, %s', async (...row) => {
    const [sheet, doc, erased, act] = row;
    const lying: Record<string, string> = {};

    if (SHEETS[sheet] !== null) {
      lying[OWN] = SHEETS[sheet];
    }

    if (DOCS[doc] !== null) {
      lying[OWN_C] = DOCS[doc];
    }

    const { w, one } = await named(lying);
    const yours = part(await w.snap(), [X.file, XC]);

    if (erased) {
      await w.remove('project.json');
    }

    if (act.startsWith('rename Z')) {
      ok(await one.rename(Z.id, 'Newer'));
    }

    const file = one.fileOf(X.id);

    if (act.endsWith('save')) {
      ok(await one.save(X.id, 'mine'));
    } else {
      ok(await one.drop(X.id));
    }

    if (!mine(sheet)) {
      expect(await w.get(OWN)).toBe(lying[OWN]);
    }

    if (!mine(doc)) {
      expect(await w.get(OWN_C)).toBe(lying[OWN_C]);
    }

    expect(part(await w.snap(), [X.file, XC])).toEqual(yours);

    if (act.endsWith('save')) {
      expect(await w.markIn(X.id)).toBe('mine');

      return;
    }

    // its own files go with it, while it has that name
    expect(await w.fileOf(X.id)).toBeUndefined();

    if (mine(sheet)) {
      expect(await w.has(OWN)).toBe(false);
    }

    if (mine(doc) && file === OWN) {
      expect(await w.has(OWN_C)).toBe(false);
    }
  });

  // the first 50 signs of the id are in the name; a hyphen at the cut is dropped. Names counted by hand.
  const k = (n: number) => 'k'.repeat(n);

  it.each<[string, string, string]>([
    ['the 50th sign is a hyphen', `${k(49)}_zzz`, `x-${k(49)}`],
    ['the 51st sign is a hyphen', `${k(50)}_zzz`, `x-${k(50)}`],
    ['the 49th sign is a hyphen', `${k(48)}_zzz`, `x-${k(48)}-z`],
    ['50 signs', k(50), `x-${k(50)}`],
    ['51 signs', k(51), `x-${k(50)}`],
    ['a short id', 'sch_q9', 'x-sch-q9'],
  ])('%s: the name, with -2 and -3 too, is known for one of the id', async (_l, id, stem) => {
    for (const [held, last] of [
      [0, ''],
      [1, '-2'],
      [2, '-3'],
    ] as const) {
      const file = `schemas/${stem}${last}.json`;
      const doc = `schemas/${stem}${last}.contracts.json`;

      expect(`${stem}${last}`.length).toBeLessThanOrEqual(60);

      for (const [there, thereDoc, kept] of [
        [THIRD, THIRD_C, true],
        [MARKS, MARKS, true],
        [text(schemaOf(id, 'x', 'own')), text(contractsOf(id)), false],
      ] as const) {
        const seed = { id, name: 'x', file: X.file };
        const w = await memoryWorld([seed, Z]);
        const one = await w.open();

        await giveToY(w, seed);
        const others = [`schemas/${stem}.json`, `schemas/${stem}-2.json`].slice(0, held);

        await w.edit((all) => [
          ...all,
          ...others.map((f, i) => ({ id: `sch_h${i}`, file: f, name: `h${i}` })),
        ]);
        await w.put(file, there);
        await w.put(doc, thereDoc);
        once(one, 'list', 'schemas');
        ok(await one.rename(Z.id, 'New'));
        expect(one.fileOf(id)).toBe(file);

        // the file is not read: the entry waits
        once(one, 'readBytes', file);
        ok(await one.rename(Z.id, 'Newer'));
        expect(one.fileOf(id)).toBe(file);
        expect(await w.fileOf(id)).toBeUndefined();

        // project.json is erased, the schema is deleted
        const lone = new Window(one.st, one.project);
        const pj = await w.get('project.json');

        await w.remove('project.json');
        ok(await lone.drop(id));
        expect([await w.has(file), await w.has(doc)]).toEqual([kept, kept]);
        await w.put('project.json', pj);
        await w.put(file, there);
        await w.put(doc, thereDoc);

        // the file is read: only an own one brings the entry back
        ok(await one.rename(Z.id, 'Newest'));
        expect(await w.fileOf(id)).toBe(kept ? undefined : file);

        if (kept) {
          expect(one.fileOf(id)).not.toBe(file);
        }

        expect([await w.get(file), await w.get(doc)]).toEqual([there, thereDoc]);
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
      [THIRD, THIRD_C],
    ] as const) {
      for (const act of ['rename Z, save', 'rename Z, drop', 'drop without project.json']) {
        const seed = { ...X, file: former };
        const w = await memoryWorld([seed, Z]);
        const one = await w.open();

        await giveToY(w, seed);
        await w.put(file, there);
        await w.put(doc, thereDoc);
        once(one, 'list', 'schemas');
        ok(await one.rename(Z.id, 'New'));
        expect(one.fileOf(X.id)).toBe(file);

        if (act.startsWith('rename Z')) {
          ok(await one.rename(Z.id, 'Newer'));
          expect(await w.fileOf(X.id)).toBeUndefined();
        } else {
          await w.remove('project.json');
        }

        if (act.endsWith('save')) {
          ok(await one.save(X.id, 'mine'));
        } else {
          ok(await one.drop(X.id));
        }

        expect([await w.get(file), await w.get(doc)], act).toEqual([there, thereDoc]);

        if (act.endsWith('save')) {
          expect(await w.markIn(X.id)).toBe('mine');
        } else {
          expect(await w.fileOf(X.id)).toBeUndefined();
        }
      }
    }
  });
});

describe('every name made from the id is known for one', () => {
  const k = (n: number) => 'k'.repeat(n);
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
    [k(49), k(49)],
    [k(50), k(50)],
    [k(51), k(50)],
    [`${k(48)}_zzz`, `${k(48)}-z`],
    [`${k(49)}_zzz`, k(49)],
    [`${k(50)}_zzz`, k(50)],
    [k(200), k(50)],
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

          expect(namedByOwnId({ id, file }), label).toBe(true);
          expect(name.endsWith(`-${part}${end}`), label).toBe(true);
          expect(name.length, label).toBeLessThanOrEqual(60);
          expect(name, label).not.toMatch(/^-/);
          expect(held.map((e) => e.file.toLowerCase())).not.toContain(file.toLowerCase());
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
    expect(namedByOwnId({ id, file })).toBe(false);
  });
});

describe('a schema that lawfully lives under the name of its id', () => {
  const OWN_SEED: Seed = { id: X.id, name: 'x', file: OWN };
  const run = async (seed: Seed, act: (one: Window) => Promise<unknown>, erased = false) => {
    const w = await memoryWorld([seed, Z]);
    const one = await w.open();

    if (erased) {
      await w.remove('project.json');
    }

    one.st.log = [];
    ok((await act(one)) as never);
    const swap = (s: string) => s.replaceAll('x-sch-x', 'x');
    const files = Object.entries(await w.snap()).map(([n, c]) => [swap(n), swap(c)]);

    return { w, seen: { calls: calls(w, one).map(swap), files } };
  };

  it.each<[string, (one: Window) => Promise<unknown>]>([
    ['deletion', (one) => one.drop(X.id)],
    ['rename', (one) => one.rename(X.id, 'New')],
    ['save of the sheet', (one) => one.save(X.id, 'edit')],
    ['save of the contracts', (one) => one.contracts(X.id, '/new')],
    ['rename of Z', (one) => one.rename(Z.id, 'New')],
  ])('%s: the calls and the disk are those of x.json', async (_l, act) => {
    for (const erased of [false, true]) {
      expect((await run(OWN_SEED, act, erased)).seen).toEqual((await run(X, act, erased)).seen);
    }
  });

  it.each([false, true])('project.json erased: %s, both its files go', async (erased) => {
    const { w } = await run(OWN_SEED, (one) => one.drop(X.id), erased);

    expect(await w.names()).toEqual(['z.contracts.json', 'z.json']);
  });
});

describe.each<[string, Seed]>([
  ['x.json', X],
  ['orders.json of the id orders', { id: 'orders', name: 'orders', file: 'schemas/orders.json' }],
])('an ordinary name is judged as before: %s', (_name, seed) => {
  const doc = seed.file.replace(/\.json$/, '.contracts.json');

  it.each<[string, string, boolean]>([
    ['merge marks', MARKS, false],
    ['a file that is not read', text(schemaOf(seed.id, 'x')), true],
  ])('%s: the entry comes back', async (_l, content, broken) => {
    const w = await memoryWorld([seed, Z]);
    const one = await w.open();

    await w.edit((all) => all.filter((e) => e.id !== seed.id));
    await w.put(seed.file, content);

    if (broken) {
      once(one, 'readBytes', seed.file);
    }

    ok(await one.rename(Z.id, 'New'));
    expect(await w.fileOf(seed.id)).toBe(seed.file);
    expect(await w.get(seed.file)).toBe(content);
  });

  it.each([false, true])(
    'project.json erased: %s, a deletion removes the damaged files',
    async (erased) => {
      const w = await memoryWorld([seed, Z]);
      const one = await w.open();

      await w.put(seed.file, MARKS);
      await w.put(doc, MARKS);

      if (erased) {
        await w.remove('project.json');
      }

      ok(await one.drop(seed.id));
      expect([await w.has(seed.file), await w.has(doc)]).toEqual([false, false]);
    },
  );
});
