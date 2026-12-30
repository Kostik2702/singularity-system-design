// @vitest-environment node
// A window with a stale copy of the project writes contracts or starts them over.
import { describe, expect, it } from 'vitest';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  OF_Y,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  memoryWorld,
  namesake,
  ok,
  part,
  schemaOf,
  toJsonText,
  without,
} from './support';
import type { Window, World } from './support';

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const NOT_JSON = '<<<<<<< HEAD\n';
const BACKUP = /\.bak\.json$/;

async function copies(world: World) {
  return (await world.names()).filter((name) => BACKUP.test(name));
}

/** Refused before anything was written: the code, `isWritten: false`, no copy, every file as it was. */
async function untouched(world: World, code: string, act: () => Promise<unknown>): Promise<void> {
  const before = await world.snap();

  expect(await act()).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
  expect(await world.snap()).toEqual(before);
}

function lost(world: World) {
  return world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
}

it.each<[string, string, (world: World) => Promise<unknown>]>([
  [
    'window 2 deleted X',
    'schema_not_found',
    async (world) => ok(await (await world.open()).drop(SCHEMA_X.id)),
  ],
  [
    'window 2 deleted X and made Y of another name',
    'schema_not_found',
    async (world) => {
      const two = await world.open();

      ok(await two.drop(SCHEMA_X.id));
      ok(await two.create('other'));
    },
  ],
  ['the namesake', 'contracts_path_conflict', namesake],
])('S-20 no contracts for a schema that is not there: %s, %s', async (_label, code, arrange) => {
  const world = await memoryWorld();
  const one = await world.open();

  expect(ok(await one.loadContracts(SCHEMA_X.id))).toMatchObject({ kind: 'ours' });
  await arrange(world);
  await untouched(world, code, () => one.contracts(SCHEMA_X.id, '/edit'));
});

it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
  ['writes the contracts of A', (one) => one.contracts(SCHEMA_A.id, '/edit')],
  ['starts them over', (one) => one.startOver(SCHEMA_A.id)],
])('S-31 the contracts go where project.json says now: window 1 %s', async (label, act) => {
  const world = await memoryWorld([SCHEMA_A, SCHEMA_B]);
  const one = await world.open();
  const previous = await world.get('schemas/a.contracts.json');

  await world.move(SCHEMA_A.file, 'schemas/moved.json');
  await world.move('schemas/a.contracts.json', 'schemas/moved.contracts.json');
  await world.edit((all) =>
    all.map((entry) =>
      entry.id === SCHEMA_A.id ? { ...entry, file: 'schemas/moved.json' } : entry,
    ),
  );

  expect((await act(one)).ok).toBe(true);

  expect(await world.fileOf(SCHEMA_A.id)).toBe('schemas/moved.json');
  expect(await world.has(SCHEMA_A.file)).toBe(false);
  expect(await world.has('schemas/a.contracts.json')).toBe(false);
  const again = ok(await (await world.open()).loadContracts(SCHEMA_A.id));
  const isOver = label === 'starts them over';

  expect(again).toMatchObject({
    kind: 'ours',
    doc: isOver ? { schemaId: SCHEMA_A.id } : contractsOf(SCHEMA_A.id, '/edit'),
  });

  if (isOver) {
    expect((again as { doc: { edges: object } }).doc.edges).toEqual({});
  }

  const backups = await copies(world);

  expect(backups).toHaveLength(isOver ? 1 : 0);

  if (isOver) {
    expect(backups[0]).toMatch(/^moved\.contracts\.\d{8}T\d{6}Z\.bak\.json$/);
    expect(await world.get(`schemas/${backups[0]}`)).toBe(previous);
  }
});

describe('S-34 a name next to the contracts of another is taken', () => {
  const two = 'schemas/x-2.contracts.json';
  const mate = (file: string, content: string) => async (world: World) => {
    await namesake(world);
    await world.put(file, content);
  };

  interface ForeignMateCase {
    arrange: (world: World) => Promise<void>;
    isOwn: boolean;
  }

  it.each<[string, string, ForeignMateCase]>([
    [
      'another schemaId in x-2.contracts.json',
      'x-3',
      { arrange: mate(two, toJsonText(contractsOf('sch_q'))), isOwn: false },
    ],
    ['x-2.contracts.json is not JSON', 'x-3', { arrange: mate(two, NOT_JSON), isOwn: false }],
    [
      'the schemaId of X in x-2.contracts.json',
      'x-2',
      { arrange: mate(two, toJsonText(contractsOf(SCHEMA_X.id))), isOwn: true },
    ],
    [
      'only a copy next to the name',
      'x-2',
      {
        arrange: mate(
          'schemas/x-2.contracts.20261225T100000Z.bak.json',
          toJsonText(contractsOf('sch_q')),
        ),
        isOwn: false,
      },
    ],
    [
      'no namesake, no x.json, another schemaId in x.contracts.json',
      'x-2',
      {
        arrange: async (world) => {
          await lost(world);
          await world.remove(SCHEMA_X.file);
          await world.put(CONTRACTS_PATH_X, toJsonText(contractsOf('sch_q')));
        },
        isOwn: false,
      },
    ],
  ])('%s: %s', async (_label, name, { arrange, isOwn }) => {
    const world = await memoryWorld();
    const one = await world.open();
    const base = one.ours(SCHEMA_X.id);

    await arrange(world);
    const before = await world.snap();

    ok(await one.save(SCHEMA_X.id, 'edit'));
    // the base of the session is still the file the contracts were read from
    ok(await one.contracts(SCHEMA_X.id, '/edit', base));

    const made = [`schemas/${name}.json`, `schemas/${name}.contracts.json`];

    expect(await world.fileOf(SCHEMA_X.id)).toBe(made[0]);
    expect(JSON.parse(await world.get(made[1]!))).toEqual(contractsOf(SCHEMA_X.id, '/edit'));
    const after = await world.snap();

    const rewritten = ['project.json'];

    if (isOwn) {
      rewritten.push(two);
    }

    expect(without(after, ...made, 'project.json')).toEqual(without(before, ...rewritten));
    await world.healthy();
  });
});

it.each<[string, string, (world: World) => Promise<unknown>]>([
  [
    'window 2 deleted X, its contracts file stayed',
    'schema_not_found',
    async (world) => {
      const kept = await world.get(CONTRACTS_PATH_X);

      ok(await (await world.open()).drop(SCHEMA_X.id));
      await world.put(CONTRACTS_PATH_X, kept);
    },
  ],
  [
    'window 2 deleted X with both files',
    'schema_not_found',
    async (world) => ok(await (await world.open()).drop(SCHEMA_X.id)),
  ],
  ['the namesake', 'contracts_path_conflict', namesake],
])('S-35 "Start over" for a deleted schema writes nothing: %s, %s', async (_, code, arrange) => {
  const world = await memoryWorld();
  const one = await world.open();

  await arrange(world);
  await untouched(world, code, () => one.startOver(SCHEMA_X.id));
});

describe('S-36 the entry is gone and the schema could not be saved: refused before the first write', () => {
  const acts: [string, (one: Window) => Promise<unknown>][] = [
    ['writes the contracts', (one) => one.contracts(SCHEMA_X.id, '/edit')],
    ['starts them over', (one) => one.startOver(SCHEMA_X.id)],
  ];
  const files: [string, string, (world: World, one: Window) => Promise<void>][] = [
    [
      'x.json of a newer format',
      'newer_version',
      (world) =>
        world.put(SCHEMA_X.file, toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 2 })),
    ],
    [
      'x.json cannot be read',
      'io',
      async (_, one) => {
        one.storage.break('readBytes', SCHEMA_X.file);
        one.storage.break('readText', SCHEMA_X.file);
      },
    ],
    [
      'a third schema in x.json',
      'schema_mismatch',
      (world) => world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_third', 'third'))),
    ],
  ];

  for (const { file, actText, code, put, act } of files.flatMap(([file, code, put]) =>
    acts.map(([actText, act]) => ({ file, actText, code, put, act })),
  )) {
    it(`${file}, window 1 ${actText}: ${code}`, async () => {
      const world = await memoryWorld();
      const one = await world.open();

      await lost(world);
      await put(world, one);
      await untouched(world, code, () => act(one));
    });
  }
});

it.each<[string, (world: World) => Promise<void>]>([
  ['the entry is in project.json', async () => {}],
  ['there is no project.json', (world) => world.remove('project.json')],
])(
  // they are not saved yet, the answer sends for the schema
  'S-48 there is no schema file, the contracts of X lie there: written alone, as lost: %s',
  async (_label, arrange) => {
    const world = await memoryWorld();
    const one = await world.open();

    await world.remove(SCHEMA_X.file);
    await arrange(world);
    const before = await world.snap();
    const result = await one.contracts(SCHEMA_X.id, '/edit');

    expect(result).toMatchObject({ ok: true, isLost: true });
    expect(result).not.toHaveProperty('restored');
    expect(JSON.parse(await world.get(CONTRACTS_PATH_X))).toEqual(
      contractsOf(SCHEMA_X.id, '/edit'),
    );
    expect(without(await world.snap(), CONTRACTS_PATH_X)).toEqual(
      without(before, CONTRACTS_PATH_X),
    );
  },
);

/** The schema files of A and B were swapped and project.json corrected; the contracts files stayed. */
async function swapSchemas(world: World): Promise<void> {
  await world.swap(SCHEMA_A.file, SCHEMA_B.file);
  await world.edit((all) =>
    all.map((entry) => {
      if (entry.id === SCHEMA_A.id) {
        return { ...entry, file: SCHEMA_B.file };
      }

      if (entry.id === SCHEMA_B.id) {
        return { ...entry, file: SCHEMA_A.file };
      }

      return entry;
    }),
  );
}

describe('S-50 the contracts of another schema at the corrected path are not replaced', () => {
  it.each<[string, (one: Window) => Promise<unknown>, (one: Window) => Promise<unknown>]>([
    ['A is written', async () => {}, (one) => one.contracts(SCHEMA_A.id, '/edit', AT_PATH_A)],
    [
      'the third schema was renamed, A is written',
      async (one) => ok(await one.rename(SCHEMA_D.id, 'New')),
      (one) => one.contracts(SCHEMA_A.id, '/edit', AT_PATH_A),
    ],
    ['A is started over', async () => {}, (one) => one.startOver(SCHEMA_A.id)],
  ])('%s', async (_label, earlier, act) => {
    const world = await memoryWorld([SCHEMA_A, SCHEMA_B, SCHEMA_D]);
    const one = await world.open();

    await swapSchemas(world);
    await earlier(one);
    await untouched(world, 'schema_mismatch', () => act(one));
  });
  const AT_PATH_A = { kind: 'ours', file: 'schemas/a.contracts.json' } as const;
});

it.each<[string, string]>([
  ['not JSON', NOT_JSON],
  ['the schemaId of no schema of the project', toJsonText(contractsOf('sch_gone'))],
])(
  'S-51 nobody’s file at the corrected path: a copy first, then the write (%s)',
  async (_, there) => {
    const world = await memoryWorld([SCHEMA_A, SCHEMA_B]);
    const one = await world.open();
    const base = one.ours(SCHEMA_A.id);

    await world.move(SCHEMA_A.file, 'schemas/moved.json');
    await world.edit((all) =>
      all.map((entry) =>
        entry.id === SCHEMA_A.id ? { ...entry, file: 'schemas/moved.json' } : entry,
      ),
    );
    const target = 'schemas/moved.contracts.json';

    await world.put(target, there);

    const done = ok(await one.contracts(SCHEMA_A.id, '/edit', base));

    expect(JSON.parse(await world.get(target))).toEqual(contractsOf(SCHEMA_A.id, '/edit'));
    const backups = await copies(world);

    expect(backups).toHaveLength(1);
    expect(done.aside).toBe(world.path(`schemas/${backups[0]}`));
    expect(await world.get(`schemas/${backups[0]}`)).toBe(there);

    one.storage.log = [];
    expect(ok(await one.contracts(SCHEMA_A.id, '/again')).aside).toBeNull();
    expect(await copies(world)).toEqual(backups);
    expect(
      one.storage.log.filter((call) => call.path.endsWith(target)).map((call) => call.op),
    ).toEqual(['writeText']);
  },
);

it('Р-24: after the refusal a plain save of X lets the contracts through, under the new name too', async () => {
  for (const isTaken of [false, true]) {
    const world = await memoryWorld();
    const one = await world.open();
    const base = one.ours(SCHEMA_X.id);

    if (isTaken) {
      await namesake(world);
    } else {
      ok(await (await world.open()).drop(SCHEMA_X.id));
    }

    const before = await world.snap();

    expect((await one.contracts(SCHEMA_X.id, '/edit', base)).ok).toBe(false);
    ok(await one.save(SCHEMA_X.id, 'edit'));
    ok(await one.contracts(SCHEMA_X.id, '/edit', base));
    const name = isTaken ? 'x-2' : 'x';

    expect(await world.fileOf(SCHEMA_X.id)).toBe(`schemas/${name}.json`);
    expect(JSON.parse(await world.get(`schemas/${name}.contracts.json`)).schemaId).toBe(
      SCHEMA_X.id,
    );

    if (isTaken) {
      expect(part(await world.snap(), OF_Y)).toEqual(part(before, OF_Y));
    }
  }
});

it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
  ['written', (one) => one.contracts(SCHEMA_Z.id, '/edit')],
  ['started over', (one) => one.startOver(SCHEMA_Z.id)],
])('FR-9 the contracts of Z are %s: the name another window gave to Z stays', async (_, act) => {
  const world = await memoryWorld();
  const one = await world.open();

  ok(await (await world.open()).rename(SCHEMA_Z.id, 'By window 2'));
  expect((await act(one)).ok).toBe(true);
  expect((await world.entries()).find((entry) => entry.id === SCHEMA_Z.id)).toMatchObject({
    name: 'By window 2',
  });
});

it('the entry was corrected before the write and dropped in the middle of it: it comes back where C is', async () => {
  const world = await memoryWorld([SCHEMA_A, SCHEMA_B]);
  const one = await world.open();

  await world.move(SCHEMA_A.file, 'schemas/moved.json');
  await world.edit((all) =>
    all.map((entry) =>
      entry.id === SCHEMA_A.id ? { ...entry, file: 'schemas/moved.json' } : entry,
    ),
  );
  one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () =>
    world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_A.id)),
  );
  ok(await one.contracts(SCHEMA_A.id, '/edit'));
  expect(await world.fileOf(SCHEMA_A.id)).toBe('schemas/moved.json');
  expect(JSON.parse(await world.get('schemas/moved.contracts.json')).schemaId).toBe(SCHEMA_A.id);
});

it('S-34 the contracts file next to the free name cannot be read: the name is taken', async () => {
  const world = await memoryWorld();
  const one = await world.open();

  await namesake(world);
  await world.put('schemas/x-2.contracts.json', toJsonText(contractsOf(SCHEMA_X.id)));
  one.storage.break('readBytes', 'schemas/x-2.contracts.json');
  ok(await one.save(SCHEMA_X.id, 'edit'));
  expect(await world.fileOf(SCHEMA_X.id)).toBe('schemas/x-3.json');
});

it('S-34 an entry names x-2.contracts.json as its schema file, with no file there: the name is taken (3.2.2)', async () => {
  const world = await memoryWorld();
  const one = await world.open();

  await namesake(world);
  await world.edit((all) => [
    ...all,
    { id: 'sch_q', file: 'schemas/x-2.contracts.json', name: 'q' },
  ]);
  ok(await one.save(SCHEMA_X.id, 'edit'));
  expect(await world.fileOf(SCHEMA_X.id)).toBe('schemas/x-3.json');
});
