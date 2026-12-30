// @vitest-environment node
// A window with a stale copy of the project saves, renames, creates and deletes schemas. A "namesake" is a schema of
// the same name made by the other window.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import { openProject } from '@/storage/projects';
import { createDiskBackend } from '@tests/storage/support';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  OF_Y,
  Tap,
  SCHEMA_X,
  SCHEMA_Z,
  makeWorld,
  markOf,
  memoryWorld,
  namesake,
  ok,
  part,
  schemaOf,
  toJsonText,
  without,
} from './support';
import type { RawEntry, Seed, Window, World } from './support';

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

const third = toJsonText(schemaOf('sch_third', 'third'));
const NOT_JSON = '<<<<<<< HEAD\n{ "id": "sch_x" }\n';

function createEntry(id: string, file: string): RawEntry {
  return { id, file, name: id };
}

/** The files of `after` that `before` does not have. */
function added(before: Record<string, string>, after: Record<string, string>): string[] {
  return Object.keys(after).filter((key) => !(key in before));
}

/** Another writer deleted X: its entry and, unless told, its files. */
function dropEntryOfX(world: World): Promise<unknown> {
  return world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
}

async function xGone(world: World): Promise<void> {
  await dropEntryOfX(world);

  for (const file of OF_Y) {
    await world.remove(file);
  }
}

function refused(result: unknown, code: string) {
  expect(result).toMatchObject({ ok: false, error: { code } });
}

describe.each(KINDS)('[%s]', (kind) => {
  it('S-1 the edits of the deleted schema go to a file of their own, the namesake is whole', async () => {
    const world = await createWorld(kind);
    const one = await world.open();
    const { idY } = await namesake(world);
    const before = await world.snap();

    ok(await one.save(SCHEMA_X.id, 'edit'));

    const after = await world.snap();

    expect(part(after, OF_Y)).toEqual(part(before, OF_Y));
    expect(added(before, after)).toEqual(['schemas/x-2.json']);
    expect(JSON.parse(await world.get('schemas/x-2.json'))).toMatchObject({
      id: SCHEMA_X.id,
      name: 'x',
    });
    expect(new Map(await world.places())).toEqual(
      new Map([
        [idY, 'schemas/x.json'],
        [SCHEMA_X.id, 'schemas/x-2.json'],
        [SCHEMA_Z.id, 'schemas/z.json'],
      ]),
    );
    const reopened = await world.healthy();

    expect(
      reopened.manifest.schemas.filter((entry) => entry.name === 'x').map((entry) => entry.id),
    ).toHaveLength(2);
    expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
    expect(await world.markIn(idY)).toBe('of Y');
  });

  it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
    ['saves Z', (one) => one.save(SCHEMA_Z.id, 'edit')],
    ['renames Z', (one) => one.rename(SCHEMA_Z.id, 'New')],
    ['deletes Z', (one) => one.drop(SCHEMA_Z.id)],
    ['creates W', (one) => one.create('w')],
    ['writes the contracts of Z', (one) => one.contracts(SCHEMA_Z.id, '/edit')],
    ['starts the contracts of Z over', (one) => one.startOver(SCHEMA_Z.id)],
    ['deletes X', (one) => one.drop(SCHEMA_X.id)],
  ])('S-2 window 1 %s: the project opens, the namesake is whole', async (label, act) => {
    const world = await createWorld(kind);
    const one = await world.open();
    const { idY } = await namesake(world);
    const before = await world.snap();

    expect((await act(one)).ok).toBe(true);

    expect(part(await world.snap(), OF_Y)).toEqual(part(before, OF_Y));
    const ids = (await world.places()).map(([id]) => id);

    expect(ids).toContain(idY);
    expect(ids).not.toContain(SCHEMA_X.id);
    expect(ids.includes(SCHEMA_Z.id)).toBe(label !== 'deletes Z');
    await world.healthy();
    expect(await world.markIn(idY)).toBe('of Y');
  });
});

describe('S-3 a schema that is only in the list of the window', () => {
  it('is in it with a file of its own, the contracts of the namesake open, and it is still saved', async () => {
    const world = await memoryWorld();
    const one = await world.open();
    const { idY } = await namesake(world);

    ok(await one.save(SCHEMA_Z.id, 'z edit'));

    expect(one.project.manifest.schemas.map((entry) => entry.id).sort()).toEqual(
      [SCHEMA_X.id, idY, SCHEMA_Z.id].sort(),
    );
    expect(ok(await one.loadContracts(idY))).toMatchObject({
      kind: 'ours',
      doc: { schemaId: idY },
    });
    const before = await world.snap();

    ok(await one.save(SCHEMA_X.id, 'edit'));

    expect(part(await world.snap(), OF_Y)).toEqual(part(before, OF_Y));
    expect(await world.fileOf(SCHEMA_X.id)).toBe('schemas/x-2.json');
    expect((await world.healthy()).manifest.schemas).toHaveLength(3);
    expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
  });
});

describe.each<Kind>(['memory', 'disk'])('[%s] S-4 the first name that is really free', (kind) => {
  const two = 'schemas/x-2.json';

  it.each<[string, string, (world: World) => Promise<unknown>]>([
    ['no x.json either, no namesake', 'x.json', (world) => xGone(world)],
    [
      'x.json without an entry, a third schema inside',
      'x-2.json',
      async (world) => {
        await xGone(world);
        await world.put(SCHEMA_X.file, third);
      },
    ],
    [
      'x.json without an entry, not JSON',
      'x-2.json',
      async (world) => {
        await xGone(world);
        await world.put(SCHEMA_X.file, NOT_JSON);
      },
    ],
    [
      'the entry of Y names schemas/X.json, the file is there',
      'x-2.json',
      async (world) => {
        await xGone(world);
        await world.put('schemas/X.json', toJsonText(schemaOf('sch_y', 'y')));
        await world.edit((all) => [...all, createEntry('sch_y', 'schemas/X.json')]);
      },
    ],
    [
      'the namesake, x-2.json of a live schema',
      'x-3.json',
      async (world) => ok(await (await namesake(world)).two.create('x')),
    ],
    [
      'the namesake, a foreign id in x-2.json without an entry',
      'x-3.json',
      async (world) => {
        await namesake(world);
        await world.put(two, third);
      },
    ],
    [
      'the namesake, x-2.json without an entry is not JSON',
      'x-3.json',
      async (world) => {
        await namesake(world);
        await world.put(two, NOT_JSON);
      },
    ],
    [
      'the namesake, an entry without a file names x-2.json',
      'x-3.json',
      async (world) => {
        await namesake(world);
        await world.edit((all) => [...all, createEntry('sch_q', two)]);
      },
    ],
    [
      'the namesake, the entry of another names schemas/X-2.json',
      'x-3.json',
      async (world) => {
        await namesake(world);
        await world.edit((all) => [...all, createEntry('sch_q', 'schemas/X-2.json')]);
      },
    ],
  ])('%s: %s', async (_label, name, arrange) => {
    const world = await createWorld(kind);
    const one = await world.open();

    await arrange(world);
    const before = await world.snap();

    ok(await one.save(SCHEMA_X.id, 'edit'));

    const after = await world.snap();

    expect(await world.fileOf(SCHEMA_X.id)).toBe(`schemas/${name}`);
    expect(markOf(JSON.parse(await world.get(`schemas/${name}`)))).toBe('edit');
    expect(without(after, `schemas/${name}`, 'project.json')).toEqual(
      without(before, 'project.json'),
    );
    expect(ok(await openProject(new Tap(world.inner), world.dir)).manifest.schemas).toHaveLength(
      (await world.entries()).length,
    );
  });
});

it('S-6 project.json refused twice: the edits stay in one file, the repeat takes the same one', async () => {
  const world = await memoryWorld();
  const one = await world.open();

  await namesake(world);
  const before = await world.snap();

  one.storage.break('writeText', 'project.json');

  refused(await one.save(SCHEMA_X.id, 'first'), 'io');
  refused(await one.save(SCHEMA_X.id, 'second'), 'io');

  let now = await world.snap();

  expect(added(before, now)).toEqual(['schemas/x-2.json']);
  expect(without(now, 'schemas/x-2.json')).toEqual(before);
  expect(markOf(JSON.parse(await world.get('schemas/x-2.json')))).toBe('second');
  one.storage.mend();
  ok(await one.save(SCHEMA_X.id, 'third'));
  now = await world.snap();
  expect(added(before, now)).toEqual(['schemas/x-2.json']);
  expect(await world.fileOf(SCHEMA_X.id)).toBe('schemas/x-2.json');
  await world.healthy();
  expect(await world.markIn(SCHEMA_X.id)).toBe('third');
});

it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
  ['saves A', (one) => one.save(SCHEMA_A.id, 'edit')],
  ['creates W', (one) => one.create('w')],
  ['saves B with an edit', (one) => one.save(SCHEMA_B.id, 'edit')],
  ['renames B', (one) => one.rename(SCHEMA_B.id, 'New')],
  ['writes the contracts of B', (one) => one.contracts(SCHEMA_B.id, '/edit')],
])(
  'S-8 one window, project.json rolled back to A alone: it %s, no schema is lost',
  async (label, act) => {
    const world = await memoryWorld([SCHEMA_A, SCHEMA_B, SCHEMA_D]);
    const one = await world.open();

    await world.edit((all) => all.filter((entry) => entry.id === SCHEMA_A.id));
    const before = await world.snap();

    expect((await act(one)).ok).toBe(true);

    const places = await world.places();

    expect(places.slice(0, 3)).toEqual(
      [SCHEMA_A, SCHEMA_B, SCHEMA_D].map((seed) => [seed.id, seed.file]),
    );
    expect(places).toHaveLength(label === 'creates W' ? 4 : 3);
    expect(added(before, await world.snap())).toEqual(
      label === 'creates W' ? ['schemas/w.json'] : [],
    );
    const project = await world.healthy();
    const again = await world.open();

    for (const seed of [SCHEMA_A, SCHEMA_B, SCHEMA_D]) {
      expect(ok(await again.loadContracts(seed.id)), seed.id).toMatchObject({ kind: 'ours' });
    }

    expect(project.manifest.schemas).toHaveLength(places.length);

    if (label === 'saves B with an edit') {
      expect(await world.markIn(SCHEMA_B.id)).toBe('edit');
    }
  },
);

describe.each<Kind>(['memory', 'tauri adapter', 'disk'])(
  '[%s] what a save does with its file',
  (kind) => {
    it('S-12 the entry is gone, the file is of a newer format: refused, nothing written', async () => {
      const world = await createWorld(kind);
      const one = await world.open();

      await dropEntryOfX(world);
      await world.put(
        SCHEMA_X.file,
        toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 2 }),
      );
      const before = await world.snap();

      refused(await one.save(SCHEMA_X.id, 'edit'), 'newer_version');
      expect(await world.snap()).toEqual(before);
    });

    const lastId = (): string => {
      const { id, ...rest } = schemaOf(SCHEMA_X.id, 'x');

      return `\uFEFF${JSON.stringify({ ...rest, id })}`;
    };

    it.each<[string, (world: World) => Promise<void>]>([
      ['the entry is there, no x.json', (world) => world.remove(SCHEMA_X.file)],
      ['the entry is there, x.json is empty', (world) => world.put(SCHEMA_X.file, '')],
      [
        'the entry is there, x.json has no id',
        (world) => world.put(SCHEMA_X.file, '{"formatVersion":1}'),
      ],
      [
        'the entry is there, an edge to a node that is not there',
        (world) => {
          const broken = { ...schemaOf(SCHEMA_X.id, 'x'), nodes: [] };

          return world.put(SCHEMA_X.file, toJsonText(broken));
        },
      ],
      [
        'the entry is there, a BOM and id as the last key',
        (world) => world.put(SCHEMA_X.file, lastId()),
      ],
      ['no project.json, X in x.json', (world) => world.remove('project.json')],
      [
        'no project.json, no x.json, the folder is there',
        async (world) => {
          await world.remove('project.json');
          await world.remove(SCHEMA_X.file);
        },
      ],
    ])('S-13 a save heals its own file: %s', async (_label, arrange) => {
      const world = await createWorld(kind);
      const one = await world.open();

      await arrange(world);
      ok(await one.save(SCHEMA_X.id, 'edit'));
      expect(markOf(JSON.parse(await world.get(SCHEMA_X.file)))).toBe('edit');
      expect(await world.places()).toEqual([
        [SCHEMA_X.id, SCHEMA_X.file],
        [SCHEMA_Z.id, SCHEMA_Z.file],
      ]);
      expect(await world.names()).toEqual([
        'x.contracts.json',
        'x.json',
        'z.contracts.json',
        'z.json',
      ]);
      await world.healthy();
    });

    it('S-13 project.json is not JSON: the schema is written, the answer says so', async () => {
      const world = await createWorld(kind);
      const one = await world.open();

      await world.put('project.json', NOT_JSON);
      const before = await world.snap();
      const result = await one.save(SCHEMA_X.id, 'edit');

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'manifest_unreadable', reason: 'corrupt', isSchemaWritten: true },
      });
      expect(markOf(JSON.parse(await world.get(SCHEMA_X.file)))).toBe('edit');
      expect(without(await world.snap(), SCHEMA_X.file)).toEqual(without(before, SCHEMA_X.file));
    });

    it('S-14 the folder of the project was deleted: it does not come back', async () => {
      const world = await createWorld(kind);
      const one = await world.open();

      await world.inner.remove(world.dir);
      expect((await one.save(SCHEMA_X.id, 'edit')).ok).toBe(false);
      expect(await world.inner.exists(world.dir)).toBe(false);
    });
  },
);

it('S-15 every lost entry is judged by its own file', async () => {
  const createSeed = (name: string): Seed => ({
    id: `sch_${name}`,
    name,
    file: `schemas/${name}.json`,
  });
  const [schemaP, schemaQ, schemaR, schemaS] = ['p', 'q', 'r', 's'].map(createSeed) as [
    Seed,
    Seed,
    Seed,
    Seed,
  ];
  const world = await memoryWorld([schemaP, schemaQ, schemaR, schemaS, SCHEMA_Z]);
  const one = await world.open();

  await world.remove(schemaP.file);
  await world.put(schemaS.file, toJsonText(schemaOf('sch_y', 'y')));
  await world.edit((all) => [
    ...all.filter((entry) => entry.id === SCHEMA_Z.id),
    createEntry('sch_y', schemaS.file),
  ]);
  one.storage.break('readBytes', schemaR.file);
  one.storage.break('readText', schemaR.file);
  const before = await world.snap();

  ok(await one.save(SCHEMA_Z.id, 'edit'));

  expect(await world.places()).toEqual([
    [SCHEMA_Z.id, SCHEMA_Z.file],
    ['sch_y', schemaS.file],
    [schemaQ.id, schemaQ.file],
    [schemaR.id, schemaR.file],
  ]);
  expect(one.project.manifest.schemas.map((entry) => entry.id).sort()).toEqual(
    [schemaP.id, schemaQ.id, schemaR.id, schemaS.id, 'sch_y', SCHEMA_Z.id].sort(),
  );
  const files = [schemaQ.file, schemaR.file, schemaS.file];

  expect(part(await world.snap(), files)).toEqual(part(before, files));
});

describe('S-16 a path corrected in project.json by hand is not taken back', () => {
  const MOVED = 'schemas/moved.json';
  const moveSchemaA = async (world: World) => {
    await world.move(SCHEMA_A.file, MOVED);
    await world.move('schemas/a.contracts.json', 'schemas/moved.contracts.json');
    await world.edit((all) =>
      all.map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file: MOVED } : entry)),
    );
  };

  const swapSchemaFiles = async (world: World) => {
    await world.swap(SCHEMA_A.file, SCHEMA_B.file);
    await world.swap('schemas/a.contracts.json', 'schemas/b.contracts.json');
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
  };

  interface MovedSchemaCase {
    arrange: (world: World) => Promise<void>;
    act: (one: Window) => Promise<{ ok: boolean }>;
    fileOfSchemaA: string;
  }

  it.each<[string, MovedSchemaCase]>([
    [
      'moved, A is saved',
      { arrange: moveSchemaA, act: (one) => one.save(SCHEMA_A.id, 'edit'), fileOfSchemaA: MOVED },
    ],
    [
      'moved, A is renamed',
      { arrange: moveSchemaA, act: (one) => one.rename(SCHEMA_A.id, 'New'), fileOfSchemaA: MOVED },
    ],
    [
      'moved, B is saved',
      { arrange: moveSchemaA, act: (one) => one.save(SCHEMA_B.id, 'edit'), fileOfSchemaA: MOVED },
    ],
    [
      'swapped, A is saved',
      {
        arrange: swapSchemaFiles,
        act: (one) => one.save(SCHEMA_A.id, 'edit'),
        fileOfSchemaA: SCHEMA_B.file,
      },
    ],
  ])('%s', async (label, { arrange, act, fileOfSchemaA }) => {
    const world = await memoryWorld([SCHEMA_A, SCHEMA_B, SCHEMA_D]);
    const one = await world.open();

    await arrange(world);
    const places = await world.places();
    const before = await world.snap();

    expect((await act(one)).ok).toBe(true);

    expect(await world.places()).toEqual(places);
    const after = await world.snap();

    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    const worked = label === 'moved, B is saved' ? SCHEMA_B.file : fileOfSchemaA;

    expect(without(after, worked, 'project.json')).toEqual(without(before, worked, 'project.json'));
    await world.healthy();

    if (label === 'moved, A is renamed') {
      expect(JSON.parse(await world.get(fileOfSchemaA))).toMatchObject({
        id: SCHEMA_A.id,
        name: 'New',
      });
      expect((await world.entries()).find((entry) => entry.id === SCHEMA_A.id)?.name).toBe('New');
    } else {
      expect(await world.markIn(label === 'moved, B is saved' ? SCHEMA_B.id : SCHEMA_A.id)).toBe(
        'edit',
      );
    }
  });
});

describe.each<Kind>(['memory', 'disk'])('[%s] S-17', (kind) => {
  it.each(['schemas/../../other/a.json', 'project.json'])(
    'the path %s of project.json is refused, nothing in or outside the project changes',
    async (file) => {
      const world = await createWorld(kind, [SCHEMA_A, SCHEMA_B]);
      const one = await world.open();

      await world.inner.mkdir(world.inner.join(world.root, 'other'));
      await world.inner.writeText(world.inner.join(world.root, 'other', 'a.json'), 'mine');
      await world.edit((all) =>
        all.map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file } : entry)),
      );
      const before = await world.snap(world.root);

      refused(await one.save(SCHEMA_A.id, 'edit'), 'unsafe_path');
      refused(await one.rename(SCHEMA_A.id, 'New'), 'unsafe_path');
      refused(await one.drop(SCHEMA_A.id), 'unsafe_path');
      refused(await one.contracts(SCHEMA_A.id, '/edit'), 'unsafe_path');
      refused(await one.startOver(SCHEMA_A.id), 'unsafe_path');
      expect(await world.snap(world.root)).toEqual(before);
    },
  );
});

it.each<[string, string, (world: World) => Promise<unknown>]>([
  ['the namesake', 'schema_not_found', namesake],
  [
    'a third schema in x.json without an entry',
    'schema_not_found',
    async (world) => {
      await xGone(world);
      await world.put(SCHEMA_X.file, third);
    },
  ],
  ['no x.json', 'not_found', (world) => xGone(world)],
])('S-19 X is renamed after window 2 deleted it: %s, %s', async (_label, code, arrange) => {
  const world = await memoryWorld();
  const one = await world.open();

  await arrange(world);
  const before = await world.snap();

  refused(await one.rename(SCHEMA_X.id, 'New'), code);
  expect(await world.snap()).toEqual(before);
});

it('S-19 the path is given to another, X is still in the file: the rename is refused, nothing changes', async () => {
  const world = await memoryWorld();
  const one = await world.open();

  await world.edit((all) =>
    all.map((entry) => (entry.id === SCHEMA_X.id ? createEntry('sch_y', SCHEMA_X.file) : entry)),
  );
  const before = await world.snap();

  refused(await one.rename(SCHEMA_X.id, 'New'), 'schema_not_found');
  expect(await world.snap()).toEqual(before);
});

it.each(['schemas/x.json', 'schemas/X.json'])(
  'S-23 a new schema takes no name that an entry of another window holds without a file (%s)',
  async (file) => {
    const world = await memoryWorld([SCHEMA_Z]);
    const one = await world.open();

    await world.edit((all) => [...all, createEntry('sch_other', file)]);
    const { schema } = ok(await one.create('x'));

    expect(await world.fileOf(schema.id)).toBe('schemas/x-2.json');
    // not written there first and moved away afterwards
    expect(one.storage.log.filter((call) => call.path === world.path('schemas/x.json'))).toEqual(
      [],
    );
    expect((await world.entries()).find((entry) => entry.id === 'sch_other')).toEqual(
      createEntry('sch_other', file),
    );
    ok(await openProject(new Tap(world.inner), world.dir));
  },
);

it.each([
  ['schemas/Order.json', 'schemas/order.json'],
  ['schemas/straße.json', 'schemas/strasse.json'],
  ['schemas/caf\u00e9.json', 'schemas/cafe\u0301.json'],
])('S-25 two live schemas %s and %s are no conflict', async (fileA, fileB) => {
  const world = await memoryWorld([
    { ...SCHEMA_A, file: fileA },
    { ...SCHEMA_B, file: fileB },
    SCHEMA_Z,
  ]);
  const one = await world.open();
  const names = await world.names();

  ok(await one.save(SCHEMA_A.id, 'edit A'));
  ok(await one.rename(SCHEMA_B.id, 'New B'));
  ok(await one.save(SCHEMA_Z.id, 'edit Z'));
  expect(await world.places()).toEqual([
    [SCHEMA_A.id, fileA],
    [SCHEMA_B.id, fileB],
    [SCHEMA_Z.id, SCHEMA_Z.file],
  ]);
  expect(await world.names()).toEqual(names);
  await world.healthy();
  expect(await world.markIn(SCHEMA_A.id)).toBe('edit A');
  expect(JSON.parse(await world.get(fileB))).toMatchObject({ id: SCHEMA_B.id, name: 'New B' });
});

describe('S-29 the entry is gone and the file cannot be read: io, no second copy', () => {
  interface RepairCase {
    name: string;
    arrange: (world: World, one: Window) => Promise<unknown>;
    repair: (world: World, one: Window) => Promise<void>;
  }

  it.each<[string, RepairCase]>([
    [
      'the read of x.json fails',
      {
        name: 'x.json',
        arrange: async (world, one) => {
          await dropEntryOfX(world);
          one.storage.break('readBytes', SCHEMA_X.file);
          one.storage.break('readText', SCHEMA_X.file);
        },
        repair: async (_, one) => one.storage.mend(),
      },
    ],
    [
      'a folder in the place of x.json',
      {
        name: 'x.json',
        arrange: async (world) => {
          await xGone(world);
          await world.inner.mkdir(world.path(SCHEMA_X.file));
        },
        repair: (world) => world.remove(SCHEMA_X.file),
      },
    ],
    [
      'the namesake, the read of our own x-2.json without an entry fails',
      {
        name: 'x-2.json',
        arrange: async (world, one) => {
          await namesake(world);
          await world.put('schemas/x-2.json', toJsonText(schemaOf(SCHEMA_X.id, 'x', 'older')));
          one.storage.break('readBytes', 'schemas/x-2.json');
          one.storage.break('readText', 'schemas/x-2.json');
        },
        repair: async (_, one) => one.storage.mend(),
      },
    ],
  ])('%s', async (_label, { name, arrange, repair }) => {
    const world = await memoryWorld();
    const one = await world.open();

    await arrange(world, one);
    const before = await world.snap();

    refused(await one.save(SCHEMA_X.id, 'edit'), 'io');
    expect(await world.snap()).toEqual(before);
    await repair(world, one);
    ok(await one.save(SCHEMA_X.id, 'edit'));
    expect(await world.fileOf(SCHEMA_X.id)).toBe(`schemas/${name}`);
    expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
    expect(added(before, await world.snap()).filter((key) => key !== `schemas/${name}`)).toEqual(
      [],
    );
  });
});

it.each<[string, string]>([
  ['cut JSON', '{ "id": "sch_x", '],
  ['JSON without id', '{"formatVersion":1}'],
  ['an id with U+FFFD', '{"formatVersion":1,"id":"sch_\uFFFD"}'],
])(
  'S-30 the lost entry whose file does not say whose it is comes back: %s',
  async (_label, content) => {
    const world = await memoryWorld();
    const one = await world.open();

    await dropEntryOfX(world);
    await world.put(SCHEMA_X.file, content);
    const before = await world.snap();

    ok(await one.save(SCHEMA_Z.id, 'edit'));
    expect(await world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(part(await world.snap(), OF_Y)).toEqual(part(before, OF_Y));
    const again = await world.open();

    refused(await again.load(SCHEMA_X.id), 'corrupt');
  },
);

it.each<[string, (world: World) => Promise<void>, string]>([
  [
    'the files of A were moved',
    async (world) => {
      await world.move(SCHEMA_A.file, 'schemas/moved.json');
      await world.move('schemas/a.contracts.json', 'schemas/moved.contracts.json');
      await world.edit((all) =>
        all.map((entry) =>
          entry.id === SCHEMA_A.id ? { ...entry, file: 'schemas/moved.json' } : entry,
        ),
      );
    },
    SCHEMA_B.file,
  ],
  [
    'the files of A and B were swapped',
    async (world) => {
      await world.swap(SCHEMA_A.file, SCHEMA_B.file);
      await world.swap('schemas/a.contracts.json', 'schemas/b.contracts.json');
      await world.edit((all) =>
        all.map((entry) => ({
          ...entry,
          file: entry.id === SCHEMA_A.id ? SCHEMA_B.file : SCHEMA_A.file,
        })),
      );
    },
    SCHEMA_A.file,
  ],
])(
  'S-32 a deletion removes the files project.json names now: %s',
  async (_label, arrange, fileOfSchemaB) => {
    const world = await memoryWorld([SCHEMA_A, SCHEMA_B]);
    const one = await world.open();

    await arrange(world);
    const entryB = (await world.entries()).find((entry) => entry.id === SCHEMA_B.id);
    const before = await world.snap();

    ok(await one.drop(SCHEMA_A.id));
    const after = await world.snap();

    for (const [name, content] of Object.entries(after)) {
      if (name === 'project.json') {
        continue;
      }

      const keys = JSON.parse(content) as { id?: string; schemaId?: string };

      expect([keys.id, keys.schemaId], name).not.toContain(SCHEMA_A.id);
    }

    expect(await world.entries()).toEqual([entryB]);
    const ofSchemaB = [fileOfSchemaB, fileOfSchemaB.replace('.json', '.contracts.json')];

    expect(Object.keys(after).sort()).toEqual(['project.json', ...ofSchemaB].sort());
    expect(part(after, ofSchemaB)).toEqual(part(before, ofSchemaB));
    await world.healthy();
    expect(ok(await (await world.open()).loadContracts(SCHEMA_B.id))).toMatchObject({
      kind: 'ours',
    });
  },
);

it.each<[string, (one: Window) => Promise<{ ok: boolean }>]>([
  ['saves A', (one) => one.save(SCHEMA_A.id, 'edit')],
  ['renames A', (one) => one.rename(SCHEMA_A.id, 'New')],
  ['writes the contracts of A', (one) => one.contracts(SCHEMA_A.id, '/edit')],
  ['creates W', (one) => one.create('w')],
])(
  'S-33 the order and the unknown fields are those of the disk: window 1 %s',
  async (label, act) => {
    const createSeed = (name: string): Seed => ({
      id: `sch_${name}`,
      name,
      file: `schemas/${name}.json`,
    });
    const [schemaQ, schemaC, schemaN] = ['q', 'c', 'n'].map(createSeed) as [Seed, Seed, Seed];
    const world = await memoryWorld([SCHEMA_A, SCHEMA_B, schemaQ, schemaC]);
    const one = await world.open();

    await world.put(schemaN.file, toJsonText(schemaOf(schemaN.id, 'n')));
    const noted = (seed: Seed): RawEntry => ({
      id: seed.id,
      file: seed.file,
      name: seed.name,
      note: `note ${seed.id}`,
    });

    await world.edit(() => [schemaC, SCHEMA_A, schemaN, SCHEMA_B].map(noted));

    const done = await act(one);

    expect(done.ok).toBe(true);
    const entries = await world.entries();

    expect(entries.slice(0, 5).map((entry) => entry.id)).toEqual(
      [schemaC, SCHEMA_A, schemaN, SCHEMA_B, schemaQ].map((seed) => seed.id),
    );
    expect(entries).toHaveLength(label === 'creates W' ? 6 : 5);

    for (const seed of [schemaC, SCHEMA_A, schemaN, SCHEMA_B]) {
      expect(entries.find((entry) => entry.id === seed.id)?.note, seed.id).toBe(`note ${seed.id}`);
    }

    await world.healthy();
  },
);

describe('S-43 the previous name is taken: the next one is looked for in schemas/ from the old stem', () => {
  const SUBSCRIBE_EDGE = 'schemas/sub/x.json';
  const taken = async (world: World, file: string) => {
    await world.put(file, toJsonText(schemaOf('sch_y', 'y')));
    await world.edit((all) => [
      ...all.filter((entry) => entry.id !== SCHEMA_X.id),
      createEntry('sch_y', file),
    ]);
  };

  interface TakenPathCase {
    previous: string;
    arrange: (world: World) => Promise<void>;
    wanted: string;
  }

  it.each<[string, TakenPathCase]>([
    [
      'Y has schemas/sub/x.json',
      {
        previous: SUBSCRIBE_EDGE,
        arrange: (world) => taken(world, SUBSCRIBE_EDGE),
        wanted: 'schemas/x-2.json',
      },
    ],
    [
      'the same, x-2.json is of a live schema',
      {
        previous: SUBSCRIBE_EDGE,
        arrange: async (world) => {
          await taken(world, SUBSCRIBE_EDGE);
          await world.put('schemas/x-2.json', toJsonText(schemaOf('sch_q', 'q')));
          await world.edit((all) => [...all, createEntry('sch_q', 'schemas/x-2.json')]);
        },
        wanted: 'schemas/x-3.json',
      },
    ],
    [
      'a third schema in schemas/sub/x.json without an entry',
      {
        previous: SUBSCRIBE_EDGE,
        arrange: async (world) => {
          await world.put(SUBSCRIBE_EDGE, third);
          await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
        },
        wanted: 'schemas/x-2.json',
      },
    ],
    [
      'Y has schemas/x-2.json',
      {
        previous: 'schemas/x-2.json',
        arrange: (world) => taken(world, 'schemas/x-2.json'),
        wanted: 'schemas/x-2-2.json',
      },
    ],
    [
      'the path is free, no file, the folder is there',
      {
        previous: SUBSCRIBE_EDGE,
        arrange: async (world) => {
          await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
          await world.remove(SUBSCRIBE_EDGE);
        },
        wanted: SUBSCRIBE_EDGE,
      },
    ],
  ])('%s', async (_label, { previous, arrange, wanted }) => {
    const world = await memoryWorld([
      { id: SCHEMA_X.id, name: 'Orders', file: previous, hasContracts: false },
      SCHEMA_Z,
    ]);
    const one = await world.open();

    await arrange(world);
    const before = await world.snap();

    ok(await one.save(SCHEMA_X.id, 'edit'));
    const after = await world.snap();

    expect(await world.fileOf(SCHEMA_X.id)).toBe(wanted);
    expect(added(before, after)).toEqual([wanted]);
    expect(without(after, wanted, 'project.json')).toEqual(without(before, 'project.json'));
    await world.healthy();
    expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
  });
});
