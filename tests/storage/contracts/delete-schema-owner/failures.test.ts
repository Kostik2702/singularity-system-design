// @vitest-environment node
// A deletion whose `project.json` write or file removal fails or is repeated, and the order of its storage calls.
import { describe, expect, it, vi } from 'vitest';
import { createSchema, deleteSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import type { ManifestPair } from '@tests/storage/contracts/support';
import {
  type Content,
  schemaDoc,
  sheetOf,
  contractsOf,
  NOT_JSON,
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  SHEET_FILE_A,
  CONTRACTS_PATH_A,
  type Files,
  OWN_FILE_B,
  SWAPPED,
  pick,
} from './documents';
import { at, removeWorldsAfterEach, World, createWorld } from './world';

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

removeWorldsAfterEach();

describe('project.json, failures and repeats', () => {
  it.each<[string, string, (world: World) => Promise<void>]>([
    [
      'the write fails',
      'io',
      async (world) => world.storage.failOn('writeText', { match: world.manifest }),
    ],
    [
      'not JSON',
      'manifest_unreadable',
      (world) => world.storage.inner.writeText(world.manifest, NOT_JSON),
    ],
    [
      'formatVersion 2',
      'manifest_unreadable',
      async (world) => {
        const written = JSON.stringify({ ...(await world.raw()), formatVersion: 2 });

        await world.storage.inner.writeText(world.manifest, written);
      },
    ],
    [
      'the read fails',
      'manifest_unreadable',
      async (world) => world.storage.failOn('readText', { match: world.manifest }),
    ],
  ])('%s: the answer is %s, no file of the pair is touched', async (_label, code, spoil) => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);
    const project = await world.inMemory();

    await spoil(world);
    const before = await world.storage.inner.readText(world.manifest);

    expect(await deleteSchema({ adapter: world.storage, project }, 'sch_a', at)).toMatchObject({
      ok: false,
      error: { code },
    });
    expect(world.calls().filter((call) => call.includes('schemas/'))).toEqual([]);
    expect(await world.storage.inner.readText(world.manifest)).toBe(before);
    await world.expectOnly(SWAPPED);
  });

  it('a repeat after a refused project.json spares the live schema too', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);
    const project = await world.inMemory();

    world.storage.failOn('writeText', { match: world.manifest });
    expect((await deleteSchema({ adapter: world.storage, project }, 'sch_a', at)).ok).toBe(false);
    await world.drop('sch_a', project);
    await world.expectOnly(pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']));
  });

  it.each<[string, string[], string[]]>([
    ['a.json', [SHEET_FILE_A], [SHEET_FILE_A]],
    ['a.contracts.json', [CONTRACTS_PATH_A], [CONTRACTS_PATH_A]],
    ['both files', [SHEET_FILE_A, CONTRACTS_PATH_A], [SHEET_FILE_A, CONTRACTS_PATH_A]],
  ])('the removal of %s fails: the schema is deleted all the same', async (_, now, later) => {
    const files = {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: sheetOf('sch_a'),
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
    };
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], files);

    for (const name of now) {
      world.storage.failOn('remove', { match: world.path(name), times: Infinity });
    }

    await world.drop();
    await world.expectOnly(pick(files, [...now, ...Object.keys(OWN_FILE_B)]));
    world.storage.clearFailures();
    const opened = await world.open();

    expect(opened.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_b']);
    await world.expectOnly(pick(files, [...later, ...Object.keys(OWN_FILE_B)]));
  });

  it.each<[string, Files, string[]]>([
    ['a.json with the schema of B', SWAPPED, [SHEET_FILE_A]],
    [
      'a.json that is not JSON, contracts of B',
      { ...OWN_FILE_B, [SHEET_FILE_A]: NOT_JSON, [CONTRACTS_PATH_A]: contractsOf('sch_b') },
      [SHEET_FILE_A, CONTRACTS_PATH_A],
    ],
  ])('a new schema "A" does not touch what is left: %s', async (_label, files, kept) => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], files);
    const project = await world.drop();
    const left = pick(files, [...kept, 'b.json', 'b.contracts.json']);

    await world.expectOnly(left);
    const made = unwrap(await createSchema({ adapter: world.storage, project }, 'A', at));

    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/a-2.json');
    const text = await world.storage.inner.readText(world.path('a-2.json'));

    expect(JSON.parse(text)).toMatchObject({ id: made.schema.id, name: 'A' });
    await world.expectOnly({ ...left, 'a-2.json': text });
    await world.drop(made.schema.id, made.project);
    await world.expectOnly(left);
  });

  it.each([
    ['sch_a', 'sch_b'],
    ['sch_b', 'sch_a'],
  ])('%s, then %s are deleted: both sheets are left whole', async (first, second) => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);
    const left = pick(SWAPPED, [SHEET_FILE_A, 'b.json']);
    const project = await world.drop(first);

    await world.drop(second, project);
    await world.expectOnly(left);
    expect((await world.open()).manifest.schemas).toEqual([]);
    await world.expectOnly(left);
  });

  it('A is deleted once more, from the old project and from the new one', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], SWAPPED);
    const old = await world.inMemory();
    const project = await world.drop('sch_a', old);
    const left = pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']);

    await world.drop('sch_a', old);
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(left);
    expect(await deleteSchema({ adapter: world.storage, project }, 'sch_a', at)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found' },
    });
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(left);
  });

  it.each<[string, { files: Files; left: string[] }]>([
    [
      'its own files go',
      {
        files: { [SHEET_FILE_A]: sheetOf('sch_a'), [CONTRACTS_PATH_A]: contractsOf('sch_a') },
        left: [],
      },
    ],
    [
      'a sheet of B stays, a file of nobody goes',
      {
        files: { [SHEET_FILE_A]: sheetOf('sch_b'), [CONTRACTS_PATH_A]: NOT_JSON },
        left: [SHEET_FILE_A],
      },
    ],
  ])('the only schema of a project: %s', async (_label, { files, left }) => {
    const world = await createWorld('memory', [SCHEMA_A], files);

    await world.drop();

    await world.expectOnly(pick(files, left));
    expect((await world.open()).manifest.schemas).toEqual([]);
  });

  it('two deletions in a row, the second does not wait for the first: B keeps its content', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B, SCHEMA_D], {
      ...SWAPPED,
      'd.json': sheetOf('sch_d'),
    });
    const project = await world.inMemory();
    const both = [
      deleteSchema({ adapter: world.storage, project }, 'sch_a', at),
      deleteSchema({ adapter: world.storage, project }, 'sch_d', at),
    ];

    for (const done of await Promise.all(both)) {
      unwrap(done);
    }

    expect((await world.entries()).map(([id]) => id)).toContain('sch_b');
    await world.expectOnly(pick(SWAPPED, [SHEET_FILE_A, 'b.json', 'b.contracts.json']));
  });

  it('a deletion right behind a save of the same schema leaves none of its files', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], {
      ...OWN_FILE_B,
      [SHEET_FILE_A]: sheetOf('sch_a'),
      [CONTRACTS_PATH_A]: contractsOf('sch_a'),
    });
    const project = await world.inMemory();
    const save = saveSchema({ adapter: world.storage, project }, schemaDoc('sch_a') as never, at);
    const drop = deleteSchema({ adapter: world.storage, project }, 'sch_a', at);

    unwrap(await save);
    unwrap(await drop);
    expect(await world.entries()).toEqual([SCHEMA_B]);
    await world.expectOnly(OWN_FILE_B);
  });
});

describe('the journal of one deletion', () => {
  const PAIR = [`schemas/${SHEET_FILE_A}`, `schemas/${CONTRACTS_PATH_A}`];

  const journals: [string, Content, Content, string[]][] = [
    ['schema A, contracts A', sheetOf('sch_a'), contractsOf('sch_a'), PAIR],
    ['schema B, contracts A', sheetOf('sch_b'), contractsOf('sch_a'), [PAIR[1]!]],
    ['not JSON, contracts B', NOT_JSON, contractsOf('sch_b'), []],
  ];

  it.each(
    journals.map(
      ([label, schema, contracts, removed]) => [label, { schema, contracts, removed }] as const,
    ),
  )(
    'project.json, both reads, then the removals: %s',
    async (_label, { schema, contracts, removed }) => {
      const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], {
        ...OWN_FILE_B,
        [SHEET_FILE_A]: schema,
        [CONTRACTS_PATH_A]: contracts,
      });
      const project = await world.inMemory();

      unwrap(await deleteSchema({ adapter: world.storage, project }, 'sch_a', at));
      const calls = world.calls();
      const written = calls.indexOf('writeText project.json');
      const reads = PAIR.map((file) =>
        calls.findIndex((call) => /^read/.test(call) && call.endsWith(file)),
      );

      expect(written).toBeGreaterThanOrEqual(0);

      for (const read of reads) {
        expect(read).toBeGreaterThan(written);
      }

      const removals = calls.filter((call) => call.startsWith('remove'));

      expect(removals).toEqual(removed.map((file) => `remove ${file}`));

      if (removals.length > 0) {
        expect(calls.indexOf(removals[0]!)).toBeGreaterThan(Math.max(...reads));
      }
    },
  );

  const stateReads: [string, ManifestPair, Files, string[], number, number][] = [
    [
      'the files of A in place',
      SCHEMA_B,
      { [SHEET_FILE_A]: sheetOf('sch_a'), [CONTRACTS_PATH_A]: contractsOf('sch_a') },
      [],
      1,
      1,
    ],
    [
      'schema B, contracts A',
      SCHEMA_B,
      { [SHEET_FILE_A]: sheetOf('sch_b'), [CONTRACTS_PATH_A]: contractsOf('sch_a') },
      [],
      1,
      1,
    ],
    [
      'not JSON, contracts B',
      SCHEMA_B,
      { [SHEET_FILE_A]: NOT_JSON, [CONTRACTS_PATH_A]: contractsOf('sch_b') },
      [],
      1,
      1,
    ],
    [
      'both reads fail',
      SCHEMA_B,
      { [SHEET_FILE_A]: sheetOf('sch_a'), [CONTRACTS_PATH_A]: contractsOf('sch_a') },
      [SHEET_FILE_A, CONTRACTS_PATH_A],
      1,
      1,
    ],
    [
      'the file of B is schemas/a: the contracts path is shared',
      ['sch_b', 'schemas/a'],
      {
        [SHEET_FILE_A]: sheetOf('sch_a'),
        [CONTRACTS_PATH_A]: contractsOf('sch_a'),
        a: sheetOf('sch_b'),
      },
      [],
      1,
      0,
    ],
    [
      'the file of B is schemas/A.json',
      ['sch_b', 'schemas/A.json'],
      {
        [SHEET_FILE_A]: sheetOf('sch_a'),
        [CONTRACTS_PATH_A]: contractsOf('sch_a'),
        'A.json': sheetOf('sch_b'),
      },
      [],
      0,
      0,
    ],
  ];

  it.each(
    stateReads.map(
      ([label, entryB, own, unread, schemaReads, contractsReads]) =>
        [label, { entryB, own, unread, schemaReads, contractsReads }] as const,
    ),
  )('%s', async (_label, { entryB, own, unread, schemaReads, contractsReads }) => {
    const others = entryB === SCHEMA_B ? OWN_FILE_B : {};
    const files = {
      ...others,
      'd.json': sheetOf('sch_d'),
      ...own,
    };
    const world = await createWorld('memory', [SCHEMA_A, entryB, SCHEMA_D], files);
    const project = await world.inMemory();

    for (const name of unread) {
      world.storage.failOn('readBytes', { match: world.path(name), times: Infinity });
    }

    unwrap(await deleteSchema({ adapter: world.storage, project }, 'sch_a', at));
    expect(world.readsOf('project.json')).toBe(1);
    // "not more than": the exact number is what these states give
    expect(world.readsOf(`schemas/${SHEET_FILE_A}`)).toBe(schemaReads);
    expect(world.readsOf(`schemas/${CONTRACTS_PATH_A}`)).toBe(contractsReads);
    const otherReads = world
      .calls()
      .filter((call) => /^read/.test(call) && call.includes('schemas/'))
      .filter((call) => !PAIR.some((file) => call.endsWith(` ${file}`)));

    expect(otherReads).toEqual([]);
  });
});
