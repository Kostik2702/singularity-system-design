// @vitest-environment node
// SSD-789, part 1 (tester): a window with a stale copy of the project writes contracts or starts them over.
// Scenarios S-20, S-31, S-34, S-35, S-36, S-48, S-50, S-51 of the ticket.
import { describe, expect, it } from 'vitest';
import {
  A,
  B,
  D,
  OF_Y,
  X,
  Z,
  contractsOf,
  memoryWorld,
  namesake,
  ok,
  part,
  schemaOf,
  text,
  without,
} from './support';
import type { Window, World } from './support';

const XC = 'schemas/x.contracts.json';
const NOT_JSON = '<<<<<<< HEAD\n';
const BAK = /\.bak\.json$/;
const copies = async (w: World) => (await w.names()).filter((n) => BAK.test(n));

/** Refused before anything was written: the code, `isWritten: false`, no copy, every file as it was. */
async function untouched(w: World, code: string, act: () => Promise<unknown>): Promise<void> {
  const before = await w.snap();

  expect(await act()).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
  expect(await w.snap()).toEqual(before);
}

const lost = (w: World) => w.edit((all) => all.filter((e) => e.id !== X.id));

it.each<[string, string, (w: World) => Promise<unknown>]>([
  ['window 2 deleted X', 'schema_not_found', async (w) => ok(await (await w.open()).drop(X.id))],
  [
    'window 2 deleted X and made Y of another name',
    'schema_not_found',
    async (w) => {
      const two = await w.open();

      ok(await two.drop(X.id));
      ok(await two.create('other'));
    },
  ],
  ['the namesake', 'contracts_path_conflict', namesake],
])('S-20 no contracts for a schema that is not there: %s, %s', async (_label, code, arrange) => {
  const w = await memoryWorld();
  const one = await w.open();

  expect(ok(await one.loadContracts(X.id))).toMatchObject({ kind: 'ours' });
  await arrange(w);
  await untouched(w, code, () => one.contracts(X.id, '/edit'));
});

it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
  ['writes the contracts of A', (one) => one.contracts(A.id, '/edit')],
  ['starts them over', (one) => one.startOver(A.id)],
])('S-31 the contracts go where project.json says now: window 1 %s', async (label, act) => {
  const w = await memoryWorld([A, B]);
  const one = await w.open();
  const previous = await w.get('schemas/a.contracts.json');

  await w.move(A.file, 'schemas/moved.json');
  await w.move('schemas/a.contracts.json', 'schemas/moved.contracts.json');
  await w.edit((all) => all.map((e) => (e.id === A.id ? { ...e, file: 'schemas/moved.json' } : e)));

  expect((await act(one)).ok).toBe(true);

  expect(await w.fileOf(A.id)).toBe('schemas/moved.json');
  expect(await w.has(A.file)).toBe(false);
  expect(await w.has('schemas/a.contracts.json')).toBe(false);
  const again = ok(await (await w.open()).loadContracts(A.id));
  const over = label === 'starts them over';

  expect(again).toMatchObject({
    kind: 'ours',
    doc: over ? { schemaId: A.id } : contractsOf(A.id, '/edit'),
  });

  if (over) {
    expect((again as { doc: { edges: object } }).doc.edges).toEqual({});
  }

  const baks = await copies(w);

  expect(baks).toHaveLength(over ? 1 : 0);

  if (over) {
    expect(baks[0]).toMatch(/^moved\.contracts\.\d{8}T\d{6}Z\.bak\.json$/);
    expect(await w.get(`schemas/${baks[0]}`)).toBe(previous);
  }
});

describe('S-34 a name next to the contracts of another is taken', () => {
  const two = 'schemas/x-2.contracts.json';
  const mate = (file: string, content: string) => async (w: World) => {
    await namesake(w);
    await w.put(file, content);
  };

  it.each<[string, string, (w: World) => Promise<void>, boolean]>([
    ['another schemaId in x-2.contracts.json', 'x-3', mate(two, text(contractsOf('sch_q'))), false],
    ['x-2.contracts.json is not JSON', 'x-3', mate(two, NOT_JSON), false],
    ['the schemaId of X in x-2.contracts.json', 'x-2', mate(two, text(contractsOf(X.id))), true],
    [
      'only a copy next to the name',
      'x-2',
      mate('schemas/x-2.contracts.20261225T100000Z.bak.json', text(contractsOf('sch_q'))),
      false,
    ],
    [
      'no namesake, no x.json, another schemaId in x.contracts.json',
      'x-2',
      async (w) => {
        await lost(w);
        await w.remove(X.file);
        await w.put(XC, text(contractsOf('sch_q')));
      },
      false,
    ],
  ])('%s: %s', async (_label, name, arrange, own) => {
    const w = await memoryWorld();
    const one = await w.open();
    const base = one.ours(X.id);

    await arrange(w);
    const before = await w.snap();

    ok(await one.save(X.id, 'edit'));
    // the base of the session is still the file the contracts were read from
    ok(await one.contracts(X.id, '/edit', base));

    const made = [`schemas/${name}.json`, `schemas/${name}.contracts.json`];

    expect(await w.fileOf(X.id)).toBe(made[0]);
    expect(JSON.parse(await w.get(made[1]!))).toEqual(contractsOf(X.id, '/edit'));
    const after = await w.snap();

    expect(without(after, ...made, 'project.json')).toEqual(
      without(before, 'project.json', ...(own ? [two] : [])),
    );
    await w.healthy();
  });
});

it.each<[string, string, (w: World) => Promise<unknown>]>([
  [
    'window 2 deleted X, its contracts file stayed',
    'schema_not_found',
    async (w) => {
      const kept = await w.get(XC);

      ok(await (await w.open()).drop(X.id));
      await w.put(XC, kept);
    },
  ],
  [
    'window 2 deleted X with both files',
    'schema_not_found',
    async (w) => ok(await (await w.open()).drop(X.id)),
  ],
  ['the namesake', 'contracts_path_conflict', namesake],
])('S-35 "Start over" for a deleted schema writes nothing: %s, %s', async (_l, code, arrange) => {
  const w = await memoryWorld();
  const one = await w.open();

  await arrange(w);
  await untouched(w, code, () => one.startOver(X.id));
});

describe('S-36 the entry is gone and the schema could not be saved: refused before the first write', () => {
  const acts: [string, (one: Window) => Promise<unknown>][] = [
    ['writes the contracts', (one) => one.contracts(X.id, '/edit')],
    ['starts them over', (one) => one.startOver(X.id)],
  ];
  const files: [string, string, (w: World, one: Window) => Promise<void>][] = [
    [
      'x.json of a newer format',
      'newer_version',
      (w) => w.put(X.file, text({ ...schemaOf(X.id, 'x'), formatVersion: 2 })),
    ],
    [
      'x.json cannot be read',
      'io',
      async (_w, one) => {
        one.st.break('readBytes', X.file);
        one.st.break('readText', X.file);
      },
    ],
    [
      'a third schema in x.json',
      'schema_mismatch',
      (w) => w.put(X.file, text(schemaOf('sch_third', 'third'))),
    ],
  ];

  it.each(
    files.flatMap(([f, code, put]) => acts.map(([a, act]) => [f, a, code, put, act] as const)),
  )('%s, window 1 %s: %s', async (_file, _act, code, put, act) => {
    const w = await memoryWorld();
    const one = await w.open();

    await lost(w);
    await put(w, one);
    await untouched(w, code, () => act(one));
  });
});

it.each<[string, (w: World) => Promise<void>]>([
  ['the entry is in project.json', async () => {}],
  ['there is no project.json', (w) => w.remove('project.json')],
])(
  // SSD-877: they are not saved yet, the answer sends for the schema
  'S-48 there is no schema file, the contracts of X lie there: written alone, as lost: %s',
  async (_label, arrange) => {
    const w = await memoryWorld();
    const one = await w.open();

    await w.remove(X.file);
    await arrange(w);
    const before = await w.snap();
    const r = await one.contracts(X.id, '/edit');

    expect(r).toMatchObject({ ok: true, isLost: true });
    expect(r).not.toHaveProperty('restored');
    expect(JSON.parse(await w.get(XC))).toEqual(contractsOf(X.id, '/edit'));
    expect(without(await w.snap(), XC)).toEqual(without(before, XC));
  },
);

/** The schema files of A and B were swapped and project.json corrected; the contracts files stayed. */
const swapSchemas = async (w: World): Promise<void> => {
  await w.swap(A.file, B.file);
  await w.edit((all) =>
    all.map((e) => {
      if (e.id === A.id) {
        return { ...e, file: B.file };
      }

      if (e.id === B.id) {
        return { ...e, file: A.file };
      }

      return e;
    }),
  );
};

describe('S-50 the contracts of another schema at the corrected path are not replaced', () => {
  it.each<[string, (one: Window) => Promise<unknown>, (one: Window) => Promise<unknown>]>([
    ['A is written', async () => {}, (one) => one.contracts(A.id, '/edit', AT_A)],
    [
      'the third schema was renamed, A is written',
      async (one) => ok(await one.rename(D.id, 'New')),
      (one) => one.contracts(A.id, '/edit', AT_A),
    ],
    ['A is started over', async () => {}, (one) => one.startOver(A.id)],
  ])('%s', async (_label, earlier, act) => {
    const w = await memoryWorld([A, B, D]);
    const one = await w.open();

    await swapSchemas(w);
    await earlier(one);
    await untouched(w, 'schema_mismatch', () => act(one));
  });
  const AT_A = { kind: 'ours', file: 'schemas/a.contracts.json' } as const;
});

it.each<[string, string]>([
  ['not JSON', NOT_JSON],
  ['the schemaId of no schema of the project', text(contractsOf('sch_gone'))],
])(
  'S-51 nobody’s file at the corrected path: a copy first, then the write (%s)',
  async (_l, there) => {
    const w = await memoryWorld([A, B]);
    const one = await w.open();
    const base = one.ours(A.id);

    await w.move(A.file, 'schemas/moved.json');
    await w.edit((all) =>
      all.map((e) => (e.id === A.id ? { ...e, file: 'schemas/moved.json' } : e)),
    );
    const target = 'schemas/moved.contracts.json';

    await w.put(target, there);

    const done = ok(await one.contracts(A.id, '/edit', base));

    expect(JSON.parse(await w.get(target))).toEqual(contractsOf(A.id, '/edit'));
    const baks = await copies(w);

    expect(baks).toHaveLength(1);
    expect(done.aside).toBe(w.path(`schemas/${baks[0]}`));
    expect(await w.get(`schemas/${baks[0]}`)).toBe(there);

    one.st.log = [];
    expect(ok(await one.contracts(A.id, '/again')).aside).toBeNull();
    expect(await copies(w)).toEqual(baks);
    expect(one.st.log.filter((c) => c.path.endsWith(target)).map((c) => c.op)).toEqual([
      'writeText',
    ]);
  },
);

it('Р-24: after the refusal a plain save of X lets the contracts through, under the new name too', async () => {
  for (const taken of [false, true]) {
    const w = await memoryWorld();
    const one = await w.open();
    const base = one.ours(X.id);

    if (taken) {
      await namesake(w);
    } else {
      ok(await (await w.open()).drop(X.id));
    }

    const before = await w.snap();

    expect((await one.contracts(X.id, '/edit', base)).ok).toBe(false);
    ok(await one.save(X.id, 'edit'));
    ok(await one.contracts(X.id, '/edit', base));
    const name = taken ? 'x-2' : 'x';

    expect(await w.fileOf(X.id)).toBe(`schemas/${name}.json`);
    expect(JSON.parse(await w.get(`schemas/${name}.contracts.json`)).schemaId).toBe(X.id);

    if (taken) {
      expect(part(await w.snap(), OF_Y)).toEqual(part(before, OF_Y));
    }
  }
});

it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
  ['written', (one) => one.contracts(Z.id, '/edit')],
  ['started over', (one) => one.startOver(Z.id)],
])('FR-9 the contracts of Z are %s: the name another window gave to Z stays', async (_l, act) => {
  const w = await memoryWorld();
  const one = await w.open();

  ok(await (await w.open()).rename(Z.id, 'By window 2'));
  expect((await act(one)).ok).toBe(true);
  expect((await w.entries()).find((e) => e.id === Z.id)).toMatchObject({ name: 'By window 2' });
});

it('the entry was corrected before the write and dropped in the middle of it: it comes back where C is', async () => {
  const w = await memoryWorld([A, B]);
  const one = await w.open();

  await w.move(A.file, 'schemas/moved.json');
  await w.edit((all) => all.map((e) => (e.id === A.id ? { ...e, file: 'schemas/moved.json' } : e)));
  one.st.before('readText', 'project.json', 2, () =>
    w.edit((all) => all.filter((e) => e.id !== A.id)),
  );
  ok(await one.contracts(A.id, '/edit'));
  expect(await w.fileOf(A.id)).toBe('schemas/moved.json');
  expect(JSON.parse(await w.get('schemas/moved.contracts.json')).schemaId).toBe(A.id);
});

it('S-34 the contracts file next to the free name cannot be read: the name is taken', async () => {
  const w = await memoryWorld();
  const one = await w.open();

  await namesake(w);
  await w.put('schemas/x-2.contracts.json', text(contractsOf(X.id)));
  one.st.break('readBytes', 'schemas/x-2.contracts.json');
  ok(await one.save(X.id, 'edit'));
  expect(await w.fileOf(X.id)).toBe('schemas/x-3.json');
});

it('S-34 an entry names x-2.contracts.json as its schema file, with no file there: the name is taken (3.2.2)', async () => {
  const w = await memoryWorld();
  const one = await w.open();

  await namesake(w);
  await w.edit((all) => [...all, { id: 'sch_q', file: 'schemas/x-2.contracts.json', name: 'q' }]);
  ok(await one.save(X.id, 'edit'));
  expect(await w.fileOf(X.id)).toBe('schemas/x-3.json');
});
