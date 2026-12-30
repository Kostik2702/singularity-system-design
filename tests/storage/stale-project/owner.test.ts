// @vitest-environment node
// SSD-829 (tester): the id inside the schema file is asked before a write. Scenarios S-10, S-11, S-27, S-37, S-44, S-45,
// S-46, S-49, S-56 of the ticket on every storage, the start over of a file the user was not told about (G-51), and what
// a deletion removes when project.json has lost the entry (FR-20). "Whole" is byte for byte, read past the application.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import { createDiskBackend } from '@tests/storage/support';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  SCHEMA_Q,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  makeWorld,
  memoryWorld,
  ok,
  part,
  schemaOf,
  toJsonText,
  without,
} from './support';
import type { Seed, Window, World } from './support';

// the fake plugin puts the Tauri commands on window, which the node environment does not have
vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});
vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});
const KINDS = ['memory', 'memory with fileId', 'tauri adapter', 'disk'] as const;

type Kind = (typeof KINDS)[number];

async function createWorld(
  kind: Kind,
  seeds: readonly Seed[] = [SCHEMA_X, SCHEMA_Z],
): Promise<World> {
  if (kind === 'disk') {
    const backend = await createDiskBackend();

    cleanups.push(backend.cleanup);

    return makeWorld(backend.adapter, backend.root, seeds);
  }

  if (kind === 'tauri adapter') {
    fake.reset();

    return makeWorld(createTauriStorage(), '/work', seeds);
  }

  return memoryWorld(seeds, { hasFileIds: kind === 'memory with fileId' });
}

const SCHEMA_C: Seed = { id: 'sch_c', name: 'c', file: 'schemas/c.json' };
const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const CONTRACTS_PATH_A = 'schemas/a.contracts.json';
const third = toJsonText(schemaOf('sch_third', 'third', 'work of the third'));
const newerX = toJsonText({ ...schemaOf(SCHEMA_X.id, SCHEMA_X.name), formatVersion: 2 });

/** Refused with the code, and every file of the project folder is as it was: no new one, no folder. */
async function refused(world: World, code: string, act: () => Promise<unknown>, more: object = {}) {
  const [before, folders] = [await world.snap(), await world.inner.list(world.dir)];
  const result = await act();

  expect(result).toMatchObject({ ok: false, error: { code }, ...more });
  expect(await world.snap()).toEqual(before);
  expect(await world.inner.list(world.dir)).toEqual(folders);

  return result as { ok: false; error: Record<string, unknown> };
}

const NOTHING = { isWritten: false, aside: null };

function unreadable(one: Window, file: string) {
  one.storage.break('readBytes', file);
  one.storage.break('readText', file);
}

function swapEntries(world: World) {
  return world.edit((all) =>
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

function lose(world: World, id = SCHEMA_X.id) {
  return world.edit((all) => all.filter((entry) => entry.id !== id));
}

describe.each(KINDS)('[%s]', (kind) => {
  it.each<[string, (world: World) => Promise<unknown>]>([
    ['the files of A and B are swapped', (world) => world.swap(SCHEMA_A.file, SCHEMA_B.file)],
    [
      'the files of A, B and C are moved round',
      async (world) => {
        await world.swap(SCHEMA_A.file, SCHEMA_B.file);
        await world.swap(SCHEMA_B.file, SCHEMA_C.file);
      },
    ],
    ['a schema that is not in the project', (world) => world.put(SCHEMA_A.file, third)],
    [
      'an id that differs only in case',
      (world) =>
        world.put(SCHEMA_A.file, toJsonText(schemaOf(SCHEMA_A.id.toUpperCase(), SCHEMA_A.name))),
    ],
    [
      'the files of A and B are swapped, no project.json',
      async (world) => {
        await world.swap(SCHEMA_A.file, SCHEMA_B.file);
        await world.remove('project.json');
      },
    ],
  ])('S-10 what is of another under the own name is not written over: %s', async (_, arrange) => {
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B, SCHEMA_C]);
    const one = await world.open();
    const own = await world.get(SCHEMA_A.file);

    await arrange(world);
    const there = JSON.parse(await world.get(SCHEMA_A.file)) as { id: string };

    expect(there.id).not.toBe(SCHEMA_A.id);
    const refusal = await refused(world, 'schema_mismatch', () => one.save(SCHEMA_A.id, 'edit'));

    expect(refusal.error).toMatchObject({ path: world.path(SCHEMA_A.file), schemaId: there.id });
    // the file is back: the same edit is saved
    await world.put(SCHEMA_A.file, own);
    ok(await one.save(SCHEMA_A.id, 'edit'));
    expect(await world.markIn(SCHEMA_A.id)).toBe('edit');
  });

  it.each<[string, (world: World, one: Window, seedY: Seed) => Promise<unknown>]>([
    [
      // SSD-796: with a file of X or of Y the entries are put right, see below
      'has entries of X and Y with one file, and that file is of neither',
      async (world) => {
        await world.put(SCHEMA_X.file, third);
        await world.edit((all) => [{ id: SCHEMA_X.id, file: SCHEMA_X.file, name: 'x' }, ...all]);
      },
    ],
    ['is not JSON', (world) => world.put('project.json', '<<<<<<< HEAD\n')],
    ['cannot be read', async (_, one) => one.storage.break('readText', 'project.json')],
  ])('S-11 project.json %s, the file is of another', async (_, breakIt) => {
    const schemaY: Seed = { id: 'sch_y', name: 'x', file: SCHEMA_X.file };
    const world = await createWorld(kind, [schemaY, SCHEMA_Z]);
    const one = await world.open();

    await world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_X.id, 'x', 'work of X')));
    await breakIt(world, one, schemaY);
    const refusal = await refused(world, 'manifest_unreadable', () => one.save(schemaY.id, 'edit'));

    expect(refusal.error).not.toHaveProperty('isSchemaWritten');
    expect(refusal.error.path).toBe(world.path('project.json'));
  });

  it('S-11 project.json has entries of X and Y with one file, the file is of X: Y goes beside (SSD-796)', async () => {
    const schemaY: Seed = { id: 'sch_y', name: 'x', file: SCHEMA_X.file };
    const world = await createWorld(kind, [schemaY, SCHEMA_Z]);
    const one = await world.open();
    const theirs = toJsonText(schemaOf(SCHEMA_X.id, 'x', 'work of X'));

    await world.put(SCHEMA_X.file, theirs);
    await world.edit((all) => [{ id: SCHEMA_X.id, file: SCHEMA_X.file, name: 'x' }, ...all]);
    const before = await world.snap();

    expect(await one.save(schemaY.id, 'edit')).toMatchObject({ ok: true, isLost: true });
    expect(await world.places()).toEqual([
      [SCHEMA_X.id, SCHEMA_X.file],
      [SCHEMA_Z.id, SCHEMA_Z.file],
      [schemaY.id, 'schemas/x-2.json'],
    ]);
    expect(await world.markIn(schemaY.id)).toBe('edit');
    expect(await world.get(SCHEMA_X.file)).toBe(theirs);
    const after = await world.snap();

    expect(without(after, 'project.json', 'schemas/x-2.json')).toEqual(
      without(before, 'project.json'),
    );
    await world.healthy();
  });

  it.each<[string, number, number, (one: Window) => Promise<{ ok: boolean }>]>([
    ['a save of the schema', 1, 1, (one) => one.save(SCHEMA_X.id, 'edit')],
    ['a rename of the schema', 1, 1, (one) => one.rename(SCHEMA_X.id, 'New')],
    ['a write of the own contracts', 1, 0, (one) => one.contracts(SCHEMA_X.id, '/edit')],
  ])('S-27 the calls of ordinary work: %s', async (_, reads, writes, act) => {
    const world = await createWorld(kind);
    const one = await world.open();

    ok((await act(one)) as never);
    const count = (ops: string[], end: string) =>
      one.storage.log.filter((call) => ops.includes(call.op) && call.path.endsWith(end)).length;
    const read = ['readText', 'readBytes'];
    const write = ['writeText', 'writeBytes'];

    expect(count(read, 'project.json')).toBe(2);
    expect(count(write, 'project.json')).toBe(1);
    expect(count(read, SCHEMA_X.file)).toBe(reads);
    expect(count(write, SCHEMA_X.file)).toBe(writes);
    expect(count(['list'], '')).toBe(0);
    // and nothing else but the contracts themselves
    expect(one.storage.log).toHaveLength(3 + reads + Math.max(writes, 1));
  });

  const CONTRACTS = [
    ['writes the contracts of X', (one: Window) => one.contracts(SCHEMA_X.id, '/edit')],
    ['starts them over', (one: Window) => one.startOver(SCHEMA_X.id)],
  ] as const;
  const FILES: [string, string, (world: World, one: Window) => Promise<unknown>][] = [
    [
      'x.json is of X and of a newer format',
      'newer_version',
      (world) => world.put(SCHEMA_X.file, newerX),
    ],
    ['x.json cannot be read', 'io', async (_, one) => unreadable(one, SCHEMA_X.file)],
    [
      'a folder has the name x.json',
      'io',
      async (world) => {
        await world.remove(SCHEMA_X.file);
        await world.inner.mkdir(world.path(SCHEMA_X.file));
      },
    ],
  ];

  it.each(
    FILES.flatMap(([label, code, prepare]) =>
      CONTRACTS.map(([op, act]) => [label, op, code, prepare, act] as const),
    ),
  )('S-37 the entry is whole, %s: window 1 %s, %s', async (_, _op, code, arrange, act) => {
    const world = await createWorld(kind);
    const one = await world.open();

    expect(ok(await one.loadContracts(SCHEMA_X.id)).kind).toBe('ours');
    await arrange(world, one);
    const refusal = await refused(world, code, () => act(one), NOTHING);

    expect(refusal.error.path).toBe(world.path(SCHEMA_X.file));
  });

  it.each(FILES)('S-44 the entry is whole, %s: the save is refused, %s', async (_, code, act) => {
    const world = await createWorld(kind);
    const one = await world.open();

    await act(world, one);
    const refusal = await refused(world, code, () => one.save(SCHEMA_X.id, 'edit'));

    expect(refusal.error.path).toBe(world.path(SCHEMA_X.file));
  });

  it('S-45 a rename does not write into the file of another', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    await world.swap(SCHEMA_X.file, SCHEMA_Z.file);
    const refusal = await refused(world, 'schema_mismatch', () => one.rename(SCHEMA_X.id, 'New'));

    expect(refusal.error).toMatchObject({ path: world.path(SCHEMA_X.file), schemaId: SCHEMA_Z.id });
    // FR-3: the same without project.json
    await world.remove('project.json');
    await refused(world, 'schema_mismatch', () => one.rename(SCHEMA_X.id, 'New'));
  });

  it.each([true, false])(
    'S-46 the schema files of X and Z are swapped, project.json is there: %s',
    async (there) => {
      for (const [label, act] of CONTRACTS) {
        const world = await createWorld(kind);
        const one = await world.open();

        expect(ok(await one.loadContracts(SCHEMA_X.id)).kind).toBe('ours');
        await world.swap(SCHEMA_X.file, SCHEMA_Z.file);

        if (!there) {
          await world.remove('project.json');
        }

        const refusal = await refused(world, 'schema_mismatch', () => act(one), NOTHING);

        expect(refusal.error, label).toMatchObject({
          path: world.path(SCHEMA_X.file),
          schemaId: SCHEMA_Z.id,
        });
      }
    },
  );

  const OPS: [string, (one: Window) => Promise<unknown>, object][] = [
    ['saves A', (one) => one.save(SCHEMA_A.id, 'edit'), {}],
    ['renames A', (one) => one.rename(SCHEMA_A.id, 'New'), {}],
    ['writes the contracts of A', (one) => one.contracts(SCHEMA_A.id, '/edit'), NOTHING],
    ['starts the contracts of A over', (one) => one.startOver(SCHEMA_A.id), NOTHING],
    [
      'starts over the contracts of A it was told about',
      (one) => one.startOver(SCHEMA_A.id, CONTRACTS_PATH_A),
      NOTHING,
    ],
  ];

  it.each(
    OPS.flatMap(([title, act, more]) =>
      [false, true].map((renamed) => [title, renamed, act, more] as const),
    ),
  )(
    'S-49 the entries of A and B are swapped, the files are not: window 1 %s (the third renamed before: %s)',
    async (_, renamed, act, more) => {
      const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B, SCHEMA_D]);
      const one = await world.open();
      const base = one.ours(SCHEMA_A.id);

      await swapEntries(world);

      if (renamed) {
        ok(await one.rename(SCHEMA_D.id, 'New'));
        // the copy of the window has the path of the disk by now: a check "only when the paths differ" would pass
        expect(one.fileOf(SCHEMA_A.id)).toBe(SCHEMA_B.file);
      }

      const refusal = await refused(world, 'schema_mismatch', () => act(one), more);

      expect(refusal.error).toMatchObject({
        path: world.path(SCHEMA_B.file),
        schemaId: SCHEMA_B.id,
      });
      // the base of the earlier read changes nothing
      await refused(
        world,
        'schema_mismatch',
        () => one.contracts(SCHEMA_A.id, '/edit', base),
        NOTHING,
      );
    },
  );

  it.each<[string, string, string, boolean, boolean]>([
    [
      'schema Y without an entry, the contracts of Y',
      toJsonText(schemaOf('sch_y', 'x')),
      toJsonText(contractsOf('sch_y')),
      true,
      true,
    ],
    ['JSON without `id`, contracts without `schemaId`', '{"nodes":[]}', '{"edges":{}}', true, true],
    [
      'schema X, the contracts of X',
      toJsonText(schemaOf(SCHEMA_X.id, 'x')),
      toJsonText(contractsOf(SCHEMA_X.id)),
      false,
      false,
    ],
    [
      'schema Y without an entry, the contracts of X',
      toJsonText(schemaOf('sch_y', 'x')),
      toJsonText(contractsOf(SCHEMA_X.id)),
      true,
      false,
    ],
    // the rest of the pairs and of the owners FR-20 names
    [
      'schema X, the contracts of Y',
      toJsonText(schemaOf(SCHEMA_X.id, 'x')),
      toJsonText(contractsOf('sch_y')),
      false,
      true,
    ],
    ['not JSON, not JSON', '{oops', '{oops', true, true],
    ['not JSON, the contracts of X', '{oops', toJsonText(contractsOf(SCHEMA_X.id)), true, false],
    ['schema X, not JSON', toJsonText(schemaOf(SCHEMA_X.id, 'x')), '{oops', false, true],
    [
      'the ids of X in another case',
      toJsonText(schemaOf('SCH_X', 'x')),
      toJsonText(contractsOf('SCH_X')),
      true,
      true,
    ],
    [
      'the ids that could not be decoded',
      toJsonText(schemaOf('sch_\uFFFD', 'x')),
      toJsonText(contractsOf('sch_\uFFFD')),
      true,
      true,
    ],
    [
      'the id of X under the key of the other file',
      '{"schemaId":"sch_x"}',
      '{"id":"sch_x"}',
      true,
      true,
    ],
    [
      'schema X and its contracts of a newer format',
      newerX,
      toJsonText({ ...contractsOf(SCHEMA_X.id), formatVersion: 2 }),
      false,
      false,
    ],
    [
      'schema Z once more, its contracts',
      toJsonText(schemaOf(SCHEMA_Z.id, 'z')),
      toJsonText(contractsOf(SCHEMA_Z.id)),
      true,
      true,
    ],
  ])(
    'S-56 the entry of X is gone, x.json is %s',
    async (_, schema, contracts, stays, contractsStay) => {
      const world = await createWorld(kind);
      const one = await world.open();

      await lose(world);
      await world.put(SCHEMA_X.file, schema);
      await world.put(CONTRACTS_PATH_X, contracts);
      const before = await world.snap();

      ok(await one.drop(SCHEMA_X.id));
      expect((await world.places()).map(([id]) => id)).toEqual([SCHEMA_Z.id]);
      const gone = [
        ...(stays ? [] : [SCHEMA_X.file]),
        ...(contractsStay ? [] : [CONTRACTS_PATH_X]),
      ];

      expect(without(await world.snap(), 'project.json')).toEqual(
        without(before, 'project.json', ...gone),
      );
      expect(one.fileOf(SCHEMA_X.id)).toBeUndefined();
    },
  );

  it('FR-20 a file that is not there or cannot be read, a folder in its place', async () => {
    for (const file of [SCHEMA_X.file, CONTRACTS_PATH_X]) {
      for (const what of ['gone', 'unreadable', 'folder'] as const) {
        const world = await createWorld(kind);
        const one = await world.open();

        await lose(world);

        if (what === 'unreadable') {
          one.storage.break('readBytes', file);
        } else {
          await world.remove(file);
        }

        if (what === 'folder') {
          await world.inner.mkdir(world.path(file));
          await world.put(`${file}/inside.txt`, 'kept');
        }

        const before = await world.snap();

        ok(await one.drop(SCHEMA_X.id));
        const other = file === SCHEMA_X.file ? CONTRACTS_PATH_X : SCHEMA_X.file;

        expect(without(await world.snap(), 'project.json'), `${file} ${what}`).toEqual(
          without(before, 'project.json', other),
        );
      }
    }
  });

  it('FR-20 the entry goes during the deletion, right before its only read of project.json', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    one.storage.before({ op: 'readText', ends: 'project.json', nth: 1 }, async () => {
      await lose(world);
      await world.put(SCHEMA_X.file, third);
    });
    ok(await one.drop(SCHEMA_X.id));
    const after = await world.snap();

    expect(after[SCHEMA_X.file]).toBe(third);
    expect(after).not.toHaveProperty([CONTRACTS_PATH_X]);
    expect(
      one.storage.log.filter((call) => call.path.endsWith('project.json')).map((call) => call.op),
    ).toEqual(['readText', 'writeText']);
  });

  it('FR-20 its files are held by another entry: nothing under them is touched', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    await world.edit((all) =>
      all.map((entry) =>
        entry.id === SCHEMA_X.id ? { ...entry, id: SCHEMA_Q.id, name: 'q' } : entry,
      ),
    );
    await world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_Q.id, 'q')));
    const before = await world.snap();

    ok(await one.drop(SCHEMA_X.id));
    expect(part(await world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X, SCHEMA_Z.file])).toEqual(
      part(before, [SCHEMA_X.file, CONTRACTS_PATH_X, SCHEMA_Z.file]),
    );
  });

  // SSD-777 stays for what the user sees as X: the entry is there, or there is no project.json to say otherwise
  it.each<[string, (world: World) => Promise<unknown>]>([
    ['the entry is there', async () => {}],
    ['no project.json', (world) => world.remove('project.json')],
  ])('SSD-777 is as it was but for the contracts of others (SSD-804), %s', async (_, arrange) => {
    const rows: [string, string, boolean, boolean][] = [
      // SSD-804: the contracts of a schema that is not in the project stay
      [third, toJsonText(contractsOf('sch_third')), false, true],
      ['{oops', '{oops', false, false],
      [toJsonText(schemaOf(SCHEMA_X.id, 'x')), toJsonText(contractsOf(SCHEMA_X.id)), false, false],
      [toJsonText(schemaOf(SCHEMA_Z.id, 'z')), toJsonText(contractsOf(SCHEMA_X.id)), true, false],
      ['{oops', toJsonText(contractsOf(SCHEMA_Z.id)), true, true],
    ];

    for (const [schema, contracts, stays, contractsStay] of rows) {
      const world = await createWorld(kind);
      const one = await world.open();

      await world.put(SCHEMA_X.file, schema);
      await world.put(CONTRACTS_PATH_X, contracts);
      await arrange(world);
      ok(await one.drop(SCHEMA_X.id));
      expect([await world.has(SCHEMA_X.file), await world.has(CONTRACTS_PATH_X)], schema).toEqual([
        stays,
        contractsStay,
      ]);
    }
  });

  it('FR-20 project.json cannot be read: the deletion is refused, nothing goes', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    await world.put('project.json', '{oops');
    await refused(world, 'manifest_unreadable', () => one.drop(SCHEMA_X.id));
    const two = await (async () => {
      const again = await createWorld(kind);

      return { world: again, one: await again.open() };
    })();

    two.one.storage.break('readText', 'project.json');
    await refused(two.world, 'manifest_unreadable', () => two.one.drop(SCHEMA_X.id));
  });

  describe('G-51 the contracts the user was told about lie elsewhere by now', () => {
    const MOVED = 'schemas/moved.json';
    const MOVED_CONTRACTS = 'schemas/moved.contracts.json';

    it.each<[string, string, string | null, 'before' | 'after']>([
      [
        'the own contracts',
        'contracts_path_conflict',
        toJsonText(contractsOf(SCHEMA_X.id, '/moved')),
        'before',
      ],
      ['nothing', 'contracts_path_conflict', null, 'before'],
      ['not JSON', 'contracts_path_conflict', '{oops', 'before'],
      [
        'the contracts of a schema not in the project',
        'contracts_path_conflict',
        toJsonText(contractsOf('sch_gone')),
        'before',
      ],
      ['the contracts of Z', 'schema_mismatch', toJsonText(contractsOf(SCHEMA_Z.id)), 'before'],
      [
        'the own contracts',
        'contracts_path_conflict',
        toJsonText(contractsOf(SCHEMA_X.id, '/moved')),
        'after',
      ],
      ['nothing', 'contracts_path_conflict', null, 'after'],
      ['not JSON', 'contracts_path_conflict', '{oops', 'after'],
      ['the contracts of Z', 'schema_mismatch', toJsonText(contractsOf(SCHEMA_Z.id)), 'after'],
    ])('%s there: %s (%#)', async (_, code, there, when) => {
      const world = await createWorld(kind);
      const one = await world.open();

      await world.put(CONTRACTS_PATH_X, '{told');
      await world.move(SCHEMA_X.file, MOVED);

      if (there !== null) {
        await world.put(MOVED_CONTRACTS, there);
      }

      await world.edit((all) =>
        all.map((entry) => (entry.id === SCHEMA_X.id ? { ...entry, file: MOVED } : entry)),
      );

      // `after`: another operation has brought the path of the disk into the window
      if (when === 'after') {
        ok(await one.rename(SCHEMA_Z.id, 'New'));
        expect(one.fileOf(SCHEMA_X.id)).toBe(MOVED);
      }

      const refusal = await refused(
        world,
        code,
        () => one.startOver(SCHEMA_X.id, CONTRACTS_PATH_X),
        NOTHING,
      );

      expect(refusal.error.path).toBe(world.path(MOVED_CONTRACTS));
      // the window learns the path, the user is told about the file of now: it goes through, with a copy
      ok(await one.rename(SCHEMA_Z.id, 'New'));
      const done = ok(await one.startOver(SCHEMA_X.id, MOVED_CONTRACTS));

      expect(JSON.parse(await world.get(MOVED_CONTRACTS))).toMatchObject({
        schemaId: SCHEMA_X.id,
        edges: {},
      });

      if (there === null) {
        expect(done.aside).toBeNull();
      } else {
        expect(await world.inner.readText(done.aside!)).toBe(there);
      }

      expect(await world.get(CONTRACTS_PATH_X)).toBe('{told');
    });
  });

  it('FR-14 (1) a document of another schema is refused before any reading', async () => {
    const world = await createWorld(kind);
    const one = await world.open();
    const { saveContracts } = await import('@/storage/projects');
    const result = await saveContracts(
      { adapter: one.storage, project: one.project },
      { schemaId: SCHEMA_X.id, doc: contractsOf(SCHEMA_Z.id), base: one.ours(SCHEMA_X.id) },
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_mismatch' }, ...NOTHING });
    expect(one.storage.log).toEqual([]);
  });
});

it('control: `refused` sees a changed byte, a new file and a new empty folder', async () => {
  const no = { ok: false, error: { code: 'io' } };

  for (const act of [
    (world: World) => world.put(SCHEMA_X.file, `${toJsonText(schemaOf(SCHEMA_X.id, 'x'))} `),
    (world: World) => world.put('schemas/x-2.json', '{}'),
    (world: World) => world.inner.mkdir(world.path('new')),
  ]) {
    const world = await memoryWorld();

    await expect(refused(world, 'io', async () => (await act(world), no))).rejects.toThrow();
  }
});
