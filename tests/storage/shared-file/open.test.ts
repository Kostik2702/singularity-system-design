// @vitest-environment node
// What a project with several entries of one schema file opens as, and when it does not open.
import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectOpenResult, ProjectListing } from '@/common/types/storage/projects/project';
import { listProjects, openProject } from '@/storage/projects';
import { Tap, contractsOf, ok, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';
import {
  KINDS,
  PLACE,
  SHARED,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  broken,
  cleanup,
  entryOf,
  idsIn,
  namesIn,
  put,
  putContracts,
  createSeed,
  sheet,
} from './support';

afterEach(cleanup);

async function openWith(world: World) {
  const tap = new Tap(world.inner);

  return { tap, answer: await openProject(tap, world.dir) };
}

async function listWith(world: World) {
  const tap = new Tap(world.inner);
  const all = ok(await listProjects(tap, world.root));

  expect(all).toHaveLength(1);

  return { tap, listed: all[0]! };
}

function codeOf(one: ProjectOpenResult | ProjectListing): string | undefined {
  return 'error' in one ? one.error.code : undefined;
}

function readsInSchemas(tap: Tap): string[] {
  return tap.log
    .filter((call) => /^read/.test(call.op) && call.path.includes('/schemas/'))
    .map((call) => call.path);
}

describe.each(KINDS)('%s', (kind) => {
  interface SheetInFile {
    inside: Seed;
    left: Seed[];
    out: Seed;
  }

  it.each<[string, SheetInFile]>([
    ['Y', { inside: SCHEMA_Y, left: [SCHEMA_Z, SCHEMA_Y], out: SCHEMA_X }],
    ['X', { inside: SCHEMA_X, left: [SCHEMA_X, SCHEMA_Z], out: SCHEMA_Y }],
  ])(
    'S-1 the sheet of %s is in the file: its entry stays in its place',
    async (_, { inside, left, out }) => {
      const world = await broken({ kind, inside });

      await putContracts(world, inside);
      const { answer } = await openWith(world);

      expect(answer).toMatchObject({
        ok: true,
        shared: [{ file: SHARED, kept: inside.name, removed: [out.name] }],
      });
      const one = await world.open();

      expect(namesIn(one)).toEqual(left.map((seed) => seed.name));
      expect(one.project.manifest.schemas).toEqual(left.map(entryOf));

      for (const { id } of left) {
        expect(ok(await one.load(id)).nodes[0]!.name).toBe(`Of ${id}`);
      }

      expect(ok(await one.loadContracts(inside.id))).toEqual({
        kind: 'ours',
        doc: contractsOf(inside.id),
      });
      expect((await one.load(out.id)).ok).toBe(false);
    },
  );

  it.each<[string, (world: World) => Promise<unknown>, Seed[]?]>([
    ['there is no shared file', (world) => put(world, null)],
    ['it is not JSON', (world) => put(world, '<<<<<<< HEAD\n{"id":"sch_y"}')],
    ['it has no `id`', (world) => put(world, '{"formatVersion":1,"nodes":[{"id":"sch_y"}]}')],
    ['its `id` is empty', (world) => put(world, sheet({ id: '' }))],
    [
      'its `id` is the number 123, that of X the string "123"',
      (world) => put(world, sheet(SCHEMA_Y, { id: 123 })),
      [{ ...SCHEMA_X, id: '123' }, SCHEMA_Z, SCHEMA_Y],
    ],
    ['its `id` is of no schema of the project', (world) => put(world, sheet({ id: 'sch_q' }))],
    ['its `id` is that of Z, which has a file of its own', (world) => put(world, SCHEMA_Z)],
    ['its `id` is `constructor`', (world) => put(world, sheet({ id: 'constructor' }))],
    ['its `id` is `__proto__`', (world) => put(world, sheet({ id: '__proto__' }))],
    [
      'the entries name a contracts file, its `schemaId` is Y',
      (world) => world.put(PLACE, toJsonText(contractsOf(SCHEMA_Y.id))),
      [{ ...SCHEMA_X, file: PLACE }, SCHEMA_Z, { ...SCHEMA_Y, file: PLACE }],
    ],
    [
      'two shared files, the owner is found for the first alone',
      (world) => world.put('schemas/a.json', sheet({ id: 'sch_q' })),
      [
        SCHEMA_X,
        SCHEMA_Z,
        SCHEMA_Y,
        createSeed('sch_a', 'A', 'schemas/a.json'),
        createSeed('sch_b', 'B', 'schemas/a.json'),
      ],
    ],
    [
      'two shared files, the owner is found for the second alone',
      (world) => world.put('schemas/a.json', sheet({ id: 'sch_q' })),
      [
        createSeed('sch_a', 'A', 'schemas/a.json'),
        createSeed('sch_b', 'B', 'schemas/a.json'),
        SCHEMA_X,
        SCHEMA_Z,
        SCHEMA_Y,
      ],
    ],
  ])('S-4 the owner is not seen, %s: corrupt, every file whole', async (_, arrange, entries) => {
    const world = await broken({ kind, entries });

    await arrange(world);
    const before = await world.snap();
    const { answer } = await openWith(world);
    const { listed } = await listWith(world);

    for (const one of [answer, listed]) {
      expect(one).toMatchObject({
        error: {
          code: 'corrupt',
          path: world.path('project.json'),
          formatErrors: expect.arrayContaining([
            expect.objectContaining({ code: 'duplicate_file' }),
          ]) as unknown,
        },
      });
    }

    expect(await world.snap()).toEqual(before);
  });

  it('S-4 the control: the owner comes back, and the same project opens', async () => {
    const world = await broken({ kind, entries: [{ ...SCHEMA_X, id: '123' }, SCHEMA_Z, SCHEMA_Y] });

    for (const inside of [null, '<<<<', sheet(SCHEMA_Y, { id: 123 }), { id: 'constructor' }]) {
      await put(world, inside);
      expect((await openWith(world)).answer.ok).toBe(false);
      await put(world, SCHEMA_Y);
      expect((await openWith(world)).answer.ok).toBe(true);
    }
  });
});

function many(count: number, one: Seed, file = SHARED) {
  return Array.from({ length: count }, (_, i) =>
    createSeed(`${one.id}_${i}`, `${one.name} ${i}`, file),
  );
}

describe('S-2 more entries and more shared files', () => {
  const schemaW = createSeed('sch_w', 'Склад', SHARED);
  const [schemaA, schemaB] = [
    createSeed('sch_a', 'A', 'schemas/a.json'),
    createSeed('sch_b', 'B', 'schemas/a.json'),
  ];

  interface SharedEntries {
    entries: readonly Seed[];
    left: string[];
    shared: object[];
  }

  it.each<[string, SharedEntries]>([
    [
      'three of one file, the owner in the middle',
      {
        entries: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z, schemaW],
        left: [SCHEMA_Y.id, SCHEMA_Z.id],
        shared: [{ file: SHARED, kept: SCHEMA_Y.name, removed: [SCHEMA_X.name, schemaW.name] }],
      },
    ],
    [
      'two files of two entries each, mixed',
      {
        entries: [schemaA, SCHEMA_X, SCHEMA_Z, schemaB, SCHEMA_Y],
        left: [SCHEMA_Z.id, schemaB.id, SCHEMA_Y.id],
        shared: [
          { file: schemaA.file, kept: 'B', removed: ['A'] },
          { file: SHARED, kept: SCHEMA_Y.name, removed: [SCHEMA_X.name] },
        ],
      },
    ],
    [
      'X and Y of one name',
      {
        entries: [{ ...SCHEMA_X, name: SCHEMA_Y.name }, SCHEMA_Z, SCHEMA_Y],
        left: [SCHEMA_Z.id, SCHEMA_Y.id],
        shared: [{ file: SHARED, kept: SCHEMA_Y.name, removed: [SCHEMA_Y.name] }],
      },
    ],
    [
      'X and Y of x.json and W of X.json',
      {
        entries: [SCHEMA_X, SCHEMA_Z, SCHEMA_Y, { ...schemaW, file: 'schemas/X.json' }],
        left: [SCHEMA_Z.id, SCHEMA_Y.id, schemaW.id],
        shared: [{ file: SHARED, kept: SCHEMA_Y.name, removed: [SCHEMA_X.name] }],
      },
    ],
    [
      'twenty of one file, the owner the last',
      {
        entries: [...many(19, SCHEMA_X), SCHEMA_Y, SCHEMA_Z],
        left: [SCHEMA_Y.id, SCHEMA_Z.id],
        shared: [
          {
            file: SHARED,
            kept: SCHEMA_Y.name,
            removed: many(19, SCHEMA_X).map((seed) => seed.name),
          },
        ],
      },
    ],
  ])('%s', async (_, { entries, left, shared }) => {
    const world = await broken({ entries });

    if (entries.includes(schemaA)) {
      await world.put(schemaA.file, sheet(schemaB));
    }

    const { answer } = await openWith(world);

    expect(answer).toMatchObject({ ok: true, shared });
    expect((answer as ProjectOpenResult).shared).toHaveLength(shared.length);
    const one = await world.open();

    expect(idsIn(one)).toEqual(left);

    // Every one of them opens with what is its own
    for (const id of left) {
      expect(ok(await one.load(id)).nodes[0]!.name).toBe(`Of ${id}`);
    }

    const { listed } = await listWith(world);

    expect(listed).toMatchObject({ manifest: { schemas: left.map((id) => ({ id })) } });
  });

  it('entries of X.json and x.json alone are no damage (G-4)', async () => {
    const world = await broken({
      entries: [SCHEMA_X, SCHEMA_Z, { ...SCHEMA_Y, file: 'schemas/X.json' }],
      inside: SCHEMA_X,
    });
    const { tap, answer } = await openWith(world);

    expect(answer).not.toHaveProperty('shared');
    expect(answer).toMatchObject({ value: { manifest: { schemas: { length: 3 } } } });
    expect(readsInSchemas(tap)).toEqual([]);
  });
});

describe('S-3 only the id is asked of the shared file', () => {
  const { nodes, edges, layout } = schemaOf(SCHEMA_Y.id, 'Старое') as unknown as Record<
    string,
    object[]
  >;
  const big = {
    formatVersion: 1,
    kind: 'architecture',
    name: 'Старое',
    nodes,
    edges,
    layout,
    'x-big': 'ы'.repeat(2_700_000),
  };

  it.each<[string, string, string?]>([
    ['starts with a BOM', `\uFEFF${sheet(SCHEMA_Y)}`],
    ['is over 5 MB, the key `id` the last', toJsonText({ ...big, id: SCHEMA_Y.id })],
    ['has a key `schemaId` with the id of X too', sheet(SCHEMA_Y, { schemaId: SCHEMA_X.id })],
    [
      'has an edge to a node that is not there',
      sheet(SCHEMA_Y, {
        edges: [{ id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_404' } }],
      }),
      'corrupt',
    ],
    ['is of a newer format', sheet(SCHEMA_Y, { formatVersion: 99 }), 'newer_version'],
  ])('%s', async (label, content, refusal) => {
    if (label.includes('5 MB')) {
      expect(Buffer.byteLength(content)).toBeGreaterThan(5_000_000);
    }

    const world = await broken({ inside: content });
    const one = await world.open();

    expect(idsIn(one)).toEqual([SCHEMA_Z.id, SCHEMA_Y.id]);
    const schemaY = await one.load(SCHEMA_Y.id);

    if (refusal === undefined) {
      expect(ok(schemaY).id).toBe(SCHEMA_Y.id);
    } else {
      expect(schemaY).toMatchObject({
        ok: false,
        error: { code: refusal, path: world.path(SHARED) },
      });
      expect((schemaY as { error: { formatErrors: unknown[] } }).error.formatErrors).not.toEqual(
        [],
      );
    }

    expect(ok(await one.load(SCHEMA_Z.id)).nodes[0]!.name).toBe(`Of ${SCHEMA_Z.id}`);
  });
});

describe('S-5 the shared file cannot be read: io, never "damaged", and asked again', () => {
  it.each<[string, (tap: Tap, world: World) => Promise<unknown>, object]>([
    [
      'the list',
      async (tap, world) => ok(await listProjects(tap, world.root))[0],
      { error: { code: 'io', path: `/work/proj/${SHARED}` } },
    ],
    [
      'the opening',
      (tap, world) => openProject(tap, world.dir),
      { ok: false, error: { code: 'io', path: `/work/proj/${SHARED}` } },
    ],
  ])('%s', async (_, act, answer) => {
    const world = await broken();
    const before = await world.snap();
    const tap = new Tap(world.inner);

    tap.break('readBytes', SHARED);
    tap.break('readText', SHARED);
    expect(await act(tap, world)).toMatchObject(answer);
    expect(await world.snap()).toEqual(before);
    tap.mend();
    const good = await act(tap, world);

    expect(good).not.toHaveProperty('error');
    expect(await world.snap()).toEqual(before);
  });

  it('a creation in the open project', async () => {
    const world = await broken();
    const one = await world.open();
    const before = await world.snap();

    one.storage.break('readBytes', SHARED);
    expect(await one.create('N')).toMatchObject({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'io', path: world.path('project.json') },
    });
    expect(await world.snap()).toEqual(before);
    one.storage.mend();
    ok(await one.create('N'));
    expect((await world.entries()).map((entry) => entry.name)).toEqual([
      SCHEMA_Z.name,
      SCHEMA_Y.name,
      'N',
    ]);
  });
});

describe('S-6 a shared file beside another damage is not repaired', () => {
  const raw = (world: World, change: (all: Record<string, unknown>) => object) => async () =>
    world.put('project.json', toJsonText(change(await world.raw())));
  const OUT = 'schemas/../x.json';

  interface RefusedProject {
    entries: readonly Seed[];
    arrange: ((world: World) => Promise<unknown>) | null;
    code: string;
  }

  it.each<[string, RefusedProject]>([
    [
      'the entry of Y twice',
      { entries: [SCHEMA_X, SCHEMA_Z, SCHEMA_Y, SCHEMA_Y], arrange: null, code: 'corrupt' },
    ],
    [
      'a second entry of Z with another file',
      {
        entries: [SCHEMA_X, SCHEMA_Z, SCHEMA_Y, { ...SCHEMA_Z, file: 'schemas/z2.json' }],
        arrange: null,
        code: 'corrupt',
      },
    ],
    [
      'an entry with the id `constructor`',
      {
        entries: [SCHEMA_X, SCHEMA_Z, SCHEMA_Y, createSeed('constructor', 'C')],
        arrange: null,
        code: 'corrupt',
      },
    ],
    [
      'the key `__proto__` in the root',
      {
        entries: [SCHEMA_X, SCHEMA_Z, SCHEMA_Y],
        arrange: async (world) =>
          world.put(
            'project.json',
            (await world.get('project.json')).replace('{', '{"__proto__":{"a":1},'),
          ),
        code: 'corrupt',
      },
    ],
    [
      'an entry without `name`',
      {
        entries: [SCHEMA_X, SCHEMA_Z, SCHEMA_Y],
        arrange: (world) =>
          raw(world, (all) => ({
            ...all,
            schemas: [...(all.schemas as object[]), { id: 'sch_n', file: 'schemas/n.json' }],
          }))(),
        code: 'corrupt',
      },
    ],
    [
      'a newer `formatVersion`',
      {
        entries: [SCHEMA_X, SCHEMA_Z, SCHEMA_Y],
        arrange: (world) => raw(world, (all) => ({ ...all, formatVersion: 99 }))(),
        code: 'newer_version',
      },
    ],
    [
      'the path leads out of schemas/',
      {
        entries: [{ ...SCHEMA_X, file: OUT }, SCHEMA_Z, { ...SCHEMA_Y, file: OUT }],
        arrange: null,
        code: 'corrupt',
      },
    ],
    [
      'the path of the second shared file leads out of schemas/',
      {
        entries: [
          SCHEMA_X,
          SCHEMA_Z,
          SCHEMA_Y,
          createSeed('sch_a', 'A', OUT),
          createSeed('sch_b', 'B', OUT),
        ],
        arrange: null,
        code: 'corrupt',
      },
    ],
  ])('%s', async (_, { entries, arrange, code }) => {
    const world = await broken({ entries: [SCHEMA_X, SCHEMA_Z, SCHEMA_Y] });

    await world.put('x.json', sheet(SCHEMA_Y));
    await world.edit(() => entries.map(entryOf) as never);
    await arrange?.(world);
    const before = await world.snap();
    const { tap, answer } = await openWith(world);
    const { tap: of, listed } = await listWith(world);

    expect([codeOf(answer), codeOf(listed)]).toEqual([code, code]);
    expect(await world.snap()).toEqual(before);
    expect([...readsInSchemas(tap), ...readsInSchemas(of)]).toEqual([]);
    expect([...tap.log, ...of.log].map((call) => call.path)).not.toContain(world.path('x.json'));
  });

  it('the control: the same journal sees the read of a project that is repaired', async () => {
    const world = await broken();

    expect(readsInSchemas((await openWith(world)).tap)).toEqual([world.path(SHARED)]);
    expect(readsInSchemas((await listWith(world)).tap)).toEqual([world.path(SHARED)]);
  });
});

it('S-9 the list: the broken project keeps its place by date, with the schemas that stay', async () => {
  const sheetPathA = createSeed('sch_a', 'A', 'schemas/a.json');
  const world = await broken({
    entries: [SCHEMA_X, sheetPathA, SCHEMA_Z, SCHEMA_Y, { ...sheetPathA, id: 'sch_b' }],
  });

  await world.put(sheetPathA.file, sheet(sheetPathA));
  const older = world.inner.join(world.root, 'older');

  await world.inner.mkdir(older);
  await world.inner.writeText(
    world.inner.join(older, 'project.json'),
    toJsonText({
      ...(await world.raw()),
      id: 'prj_o',
      name: 'Older',
      updatedAt: '2020-01-01T00:00:00.000Z',
      schemas: [],
    }),
  );
  const all = ok(await listProjects(new Tap(world.inner), world.root));

  expect(
    all.map(
      (project) =>
        'manifest' in project && [project.manifest.name, project.manifest.schemas.length],
    ),
  ).toEqual([
    ['Proj', 3],
    ['Older', 0],
  ]);
  // Neither the list nor the opening writes
  expect(await world.raw()).toMatchObject({ schemas: { length: 5 } });
});
