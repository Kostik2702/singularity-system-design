// @vitest-environment node
// The id inside the schema file is asked before a write, on every storage; also what a deletion removes when
// project.json has lost the entry. "Whole" is byte for byte, read past the application.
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

// The fake plugin puts the Tauri commands on window, which the node environment does not have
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

interface Refusal {
  code: string;
  more?: object;
}

/** Refused with the code, and every file of the project folder is as it was: no new one, no folder. */
async function refused(world: World, { code, more = {} }: Refusal, act: () => Promise<unknown>) {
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
  ])('what is of another under the own name is not written over: %s', async (_, arrange) => {
    const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B, SCHEMA_C]);
    const one = await world.open();
    const own = await world.get(SCHEMA_A.file);

    await arrange(world);
    const there = JSON.parse(await world.get(SCHEMA_A.file)) as { id: string };

    expect(there.id).not.toBe(SCHEMA_A.id);
    const refusal = await refused(world, { code: 'schema_mismatch' }, () =>
      one.save(SCHEMA_A.id, 'edit'),
    );

    expect(refusal.error).toMatchObject({ path: world.path(SCHEMA_A.file), schemaId: there.id });
    // The file is back: the same edit is saved
    await world.put(SCHEMA_A.file, own);
    ok(await one.save(SCHEMA_A.id, 'edit'));
    expect(await world.markIn(SCHEMA_A.id)).toBe('edit');
  });

  it.each<[string, (world: World, one: Window, seedY: Seed) => Promise<unknown>]>([
    [
      // With a file of X or of Y the entries are put right, see below
      'has entries of X and Y with one file, and that file is of neither',
      async (world) => {
        await world.put(SCHEMA_X.file, third);
        await world.edit((all) => [{ id: SCHEMA_X.id, file: SCHEMA_X.file, name: 'x' }, ...all]);
      },
    ],
    ['is not JSON', (world) => world.put('project.json', '<<<<<<< HEAD\n')],
    ['cannot be read', async (_, one) => one.storage.break('readText', 'project.json')],
  ])('project.json %s, the file is of another', async (_, breakIt) => {
    const schemaY: Seed = { id: 'sch_y', name: 'x', file: SCHEMA_X.file };
    const world = await createWorld(kind, [schemaY, SCHEMA_Z]);
    const one = await world.open();

    await world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_X.id, 'x', 'work of X')));
    await breakIt(world, one, schemaY);
    const refusal = await refused(world, { code: 'manifest_unreadable' }, () =>
      one.save(schemaY.id, 'edit'),
    );

    expect(refusal.error).not.toHaveProperty('isSchemaWritten');
    expect(refusal.error.path).toBe(world.path('project.json'));
  });

  it('project.json has entries of X and Y with one file, the file is of X: Y goes beside', async () => {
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

  interface OrdinaryCallCase {
    reads: number;
    writes: number;
    /** Asks of the mark of the contracts file: one right before the write and one right after it. */
    marks: number;
    act: (one: Window) => Promise<{ ok: boolean }>;
  }

  it.each<[string, OrdinaryCallCase]>([
    [
      'a save of the schema',
      { reads: 1, writes: 1, marks: 0, act: (one) => one.save(SCHEMA_X.id, 'edit') },
    ],
    [
      'a rename of the schema',
      { reads: 1, writes: 1, marks: 0, act: (one) => one.rename(SCHEMA_X.id, 'New') },
    ],
    [
      'a write of the own contracts',
      { reads: 1, writes: 0, marks: 2, act: (one) => one.contracts(SCHEMA_X.id, '/edit') },
    ],
  ])('the calls of ordinary work: %s', async (_, { reads, writes, marks, act }) => {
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
    expect(count(['fileMark'], '')).toBe(marks);
    // And nothing else but the contracts themselves
    expect(one.storage.log).toHaveLength(3 + reads + Math.max(writes, 1) + marks);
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

  for (const { label, op, code, arrange, act } of FILES.flatMap(([label, code, arrange]) =>
    CONTRACTS.map(([op, act]) => ({ label, op, code, arrange, act })),
  )) {
    it(`the entry is whole, ${label}: window 1 ${op}, ${code}`, async () => {
      const world = await createWorld(kind);
      const one = await world.open();

      expect(ok(await one.loadContracts(SCHEMA_X.id)).kind).toBe('ours');
      await arrange(world, one);
      const refusal = await refused(world, { code, more: NOTHING }, () => act(one));

      expect(refusal.error.path).toBe(world.path(SCHEMA_X.file));
    });
  }

  it.each(FILES)('the entry is whole, %s: the save is refused, %s', async (_, code, act) => {
    const world = await createWorld(kind);
    const one = await world.open();

    await act(world, one);
    const refusal = await refused(world, { code }, () => one.save(SCHEMA_X.id, 'edit'));

    expect(refusal.error.path).toBe(world.path(SCHEMA_X.file));
  });

  it('a rename does not write into the file of another', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    await world.swap(SCHEMA_X.file, SCHEMA_Z.file);
    const refusal = await refused(world, { code: 'schema_mismatch' }, () =>
      one.rename(SCHEMA_X.id, 'New'),
    );

    expect(refusal.error).toMatchObject({ path: world.path(SCHEMA_X.file), schemaId: SCHEMA_Z.id });
    // The same without project.json
    await world.remove('project.json');
    await refused(world, { code: 'schema_mismatch' }, () => one.rename(SCHEMA_X.id, 'New'));
  });

  it.each([true, false])(
    'the schema files of X and Z are swapped, project.json is there: %s',
    async (isThere) => {
      for (const [label, act] of CONTRACTS) {
        const world = await createWorld(kind);
        const one = await world.open();

        expect(ok(await one.loadContracts(SCHEMA_X.id)).kind).toBe('ours');
        await world.swap(SCHEMA_X.file, SCHEMA_Z.file);

        if (!isThere) {
          await world.remove('project.json');
        }

        const refusal = await refused(world, { code: 'schema_mismatch', more: NOTHING }, () =>
          act(one),
        );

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
      [false, true].map((isRenamed) => [title, isRenamed, { act, more }] as const),
    ),
  )(
    'the entries of A and B are swapped, the files are not: window 1 %s (the third renamed before: %s)',
    async (_, isRenamed, { act, more }) => {
      const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B, SCHEMA_D]);
      const one = await world.open();
      const base = one.ours(SCHEMA_A.id);

      await swapEntries(world);

      if (isRenamed) {
        ok(await one.rename(SCHEMA_D.id, 'New'));
        // The copy of the window has the path of the disk by now: a check "only when the paths differ" would pass
        expect(one.fileOf(SCHEMA_A.id)).toBe(SCHEMA_B.file);
      }

      const refusal = await refused(world, { code: 'schema_mismatch', more }, () => act(one));

      expect(refusal.error).toMatchObject({
        path: world.path(SCHEMA_B.file),
        schemaId: SCHEMA_B.id,
      });
      // The base of the earlier read changes nothing
      await refused(world, { code: 'schema_mismatch', more: NOTHING }, () =>
        one.contracts(SCHEMA_A.id, '/edit', base),
      );
    },
  );

  interface SwappedEntryCase {
    schema: string;
    contracts: string;
    isStaying: boolean;
    isContractsStaying: boolean;
  }

  it.each<[string, SwappedEntryCase]>([
    [
      'schema Y without an entry, the contracts of Y',
      {
        schema: toJsonText(schemaOf('sch_y', 'x')),
        contracts: toJsonText(contractsOf('sch_y')),
        isStaying: true,
        isContractsStaying: true,
      },
    ],
    [
      'JSON without `id`, contracts without `schemaId`',
      {
        schema: '{"nodes":[]}',
        contracts: '{"edges":{}}',
        isStaying: true,
        isContractsStaying: true,
      },
    ],
    [
      'schema X, the contracts of X',
      {
        schema: toJsonText(schemaOf(SCHEMA_X.id, 'x')),
        contracts: toJsonText(contractsOf(SCHEMA_X.id)),
        isStaying: false,
        isContractsStaying: false,
      },
    ],
    [
      'schema Y without an entry, the contracts of X',
      {
        schema: toJsonText(schemaOf('sch_y', 'x')),
        contracts: toJsonText(contractsOf(SCHEMA_X.id)),
        isStaying: true,
        isContractsStaying: false,
      },
    ],
    // The rest of the pairs and of the owners
    [
      'schema X, the contracts of Y',
      {
        schema: toJsonText(schemaOf(SCHEMA_X.id, 'x')),
        contracts: toJsonText(contractsOf('sch_y')),
        isStaying: false,
        isContractsStaying: true,
      },
    ],
    [
      'not JSON, not JSON',
      { schema: '{oops', contracts: '{oops', isStaying: true, isContractsStaying: true },
    ],
    [
      'not JSON, the contracts of X',
      {
        schema: '{oops',
        contracts: toJsonText(contractsOf(SCHEMA_X.id)),
        isStaying: true,
        isContractsStaying: false,
      },
    ],
    [
      'schema X, not JSON',
      {
        schema: toJsonText(schemaOf(SCHEMA_X.id, 'x')),
        contracts: '{oops',
        isStaying: false,
        isContractsStaying: true,
      },
    ],
    [
      'the ids of X in another case',
      {
        schema: toJsonText(schemaOf('SCH_X', 'x')),
        contracts: toJsonText(contractsOf('SCH_X')),
        isStaying: true,
        isContractsStaying: true,
      },
    ],
    [
      'the ids that could not be decoded',
      {
        schema: toJsonText(schemaOf('sch_\uFFFD', 'x')),
        contracts: toJsonText(contractsOf('sch_\uFFFD')),
        isStaying: true,
        isContractsStaying: true,
      },
    ],
    [
      'the id of X under the key of the other file',
      {
        schema: '{"schemaId":"sch_x"}',
        contracts: '{"id":"sch_x"}',
        isStaying: true,
        isContractsStaying: true,
      },
    ],
    [
      'schema X and its contracts of a newer format',
      {
        schema: newerX,
        contracts: toJsonText({ ...contractsOf(SCHEMA_X.id), formatVersion: 2 }),
        isStaying: false,
        isContractsStaying: false,
      },
    ],
    [
      'schema Z once more, its contracts',
      {
        schema: toJsonText(schemaOf(SCHEMA_Z.id, 'z')),
        contracts: toJsonText(contractsOf(SCHEMA_Z.id)),
        isStaying: true,
        isContractsStaying: true,
      },
    ],
  ])(
    'the entry of X is gone, x.json is %s',
    async (_, { schema, contracts, isStaying, isContractsStaying }) => {
      const world = await createWorld(kind);
      const one = await world.open();

      await lose(world);
      await world.put(SCHEMA_X.file, schema);
      await world.put(CONTRACTS_PATH_X, contracts);
      const before = await world.snap();

      ok(await one.drop(SCHEMA_X.id));
      expect((await world.places()).map(([id]) => id)).toEqual([SCHEMA_Z.id]);
      const gone: string[] = [];

      if (!isStaying) {
        gone.push(SCHEMA_X.file);
      }

      if (!isContractsStaying) {
        gone.push(CONTRACTS_PATH_X);
      }

      expect(without(await world.snap(), 'project.json')).toEqual(
        without(before, 'project.json', ...gone),
      );
      expect(one.fileOf(SCHEMA_X.id)).toBeUndefined();
    },
  );

  it('a file that is not there or cannot be read, a folder in its place', async () => {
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

  it('the entry goes during the deletion, right before its only read of project.json', async () => {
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

  it('its files are held by another entry: nothing under them is touched', async () => {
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

  // As long as the user sees it as X: the entry is there, or there is no project.json to say otherwise
  it.each<[string, (world: World) => Promise<unknown>]>([
    ['the entry is there', async () => {}],
    ['no project.json', (world) => world.remove('project.json')],
  ])('only what names another schema stays, %s', async (_, arrange) => {
    const rows: [string, string, boolean, boolean][] = [
      // The sheet and the contracts of a schema that is not in the project stay
      [third, toJsonText(contractsOf('sch_third')), true, true],
      ['{oops', '{oops', false, false],
      [toJsonText(schemaOf(SCHEMA_X.id, 'x')), toJsonText(contractsOf(SCHEMA_X.id)), false, false],
      [toJsonText(schemaOf(SCHEMA_Z.id, 'z')), toJsonText(contractsOf(SCHEMA_X.id)), true, false],
      ['{oops', toJsonText(contractsOf(SCHEMA_Z.id)), true, true],
    ];

    for (const [schema, contracts, isStaying, isContractsStaying] of rows) {
      const world = await createWorld(kind);
      const one = await world.open();

      await world.put(SCHEMA_X.file, schema);
      await world.put(CONTRACTS_PATH_X, contracts);
      await arrange(world);
      ok(await one.drop(SCHEMA_X.id));
      expect([await world.has(SCHEMA_X.file), await world.has(CONTRACTS_PATH_X)], schema).toEqual([
        isStaying,
        isContractsStaying,
      ]);
    }
  });

  it('project.json cannot be read: the deletion is refused, nothing goes', async () => {
    const world = await createWorld(kind);
    const one = await world.open();

    await world.put('project.json', '{oops');
    await refused(world, { code: 'manifest_unreadable' }, () => one.drop(SCHEMA_X.id));
    const two = await (async () => {
      const again = await createWorld(kind);

      return { world: again, one: await again.open() };
    })();

    two.one.storage.break('readText', 'project.json');
    await refused(two.world, { code: 'manifest_unreadable' }, () => two.one.drop(SCHEMA_X.id));
  });

  describe('the contracts the user was told about lie elsewhere by now', () => {
    const MOVED = 'schemas/moved.json';
    const MOVED_CONTRACTS = 'schemas/moved.contracts.json';

    interface ContractsThereCase {
      there: string | null;
      when: 'before' | 'after';
    }

    it.each<[string, string, ContractsThereCase]>([
      [
        'the own contracts there, the window has not learnt the path',
        'contracts_path_conflict',
        { there: toJsonText(contractsOf(SCHEMA_X.id, '/moved')), when: 'before' },
      ],
      [
        'nothing there, the window has not learnt the path',
        'contracts_path_conflict',
        { there: null, when: 'before' },
      ],
      [
        'not JSON there, the window has not learnt the path',
        'contracts_path_conflict',
        { there: '{oops', when: 'before' },
      ],
      [
        'the contracts of a schema not in the project there, the window has not learnt the path',
        'contracts_path_conflict',
        { there: toJsonText(contractsOf('sch_gone')), when: 'before' },
      ],
      [
        'the contracts of Z there, the window has not learnt the path',
        'schema_mismatch',
        { there: toJsonText(contractsOf(SCHEMA_Z.id)), when: 'before' },
      ],
      [
        'the own contracts there, the window has learnt the path',
        'contracts_path_conflict',
        { there: toJsonText(contractsOf(SCHEMA_X.id, '/moved')), when: 'after' },
      ],
      [
        'nothing there, the window has learnt the path',
        'contracts_path_conflict',
        { there: null, when: 'after' },
      ],
      [
        'not JSON there, the window has learnt the path',
        'contracts_path_conflict',
        { there: '{oops', when: 'after' },
      ],
      [
        'the contracts of Z there, the window has learnt the path',
        'schema_mismatch',
        { there: toJsonText(contractsOf(SCHEMA_Z.id)), when: 'after' },
      ],
    ])('%s: %s', async (_, code, { there, when }) => {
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

      const refusal = await refused(world, { code, more: NOTHING }, () =>
        one.startOver(SCHEMA_X.id, CONTRACTS_PATH_X),
      );

      expect(refusal.error.path).toBe(world.path(MOVED_CONTRACTS));
      // The window learns the path, the user is told about the file of now: it goes through, with a copy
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

  it('a document of another schema is refused before any reading', async () => {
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

    await expect(
      refused(world, { code: 'io' }, async () => {
        await act(world);

        return no;
      }),
    ).rejects.toThrow();
  }
});
