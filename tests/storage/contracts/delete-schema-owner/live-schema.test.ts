// @vitest-environment node
// A file a live schema of `project.json` holds, by its id or by its path, is neither read nor removed by a deletion.
import { promises as fs } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { ManifestPair } from '@tests/storage/contracts/support';
import {
  sheetOf,
  contractsOf,
  SCHEMA_A,
  SCHEMA_B,
  SHEET_FILE_A,
  CONTRACTS_PATH_A,
  type Files,
  OWN_FILE_B,
  SWAPPED,
  pick,
} from './documents';
import { MemoryWithIds, removeWorldsAfterEach, World, createWorld } from './world';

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

describe('a live schema is every one project.json has after the deletion', () => {
  const many = (isFirst: boolean): ManifestPair[] => {
    const rest = Array.from({ length: 198 }, (_, i): ManifestPair => [
      `sch_${i}`,
      `schemas/s${i}.json`,
    ]);

    return isFirst ? [SCHEMA_B, ...rest, SCHEMA_A] : [SCHEMA_A, ...rest, SCHEMA_B];
  };

  const FILES_OF_SCHEMA_B = [SHEET_FILE_A, 'b.json', 'b.contracts.json'];

  // `entryB`: what project.json has for B afterwards; `left`: the files that stay
  type Row = [
    string,
    ManifestPair[],
    (world: World) => Promise<void>,
    ManifestPair | null,
    string[],
  ];
  const states: Row[] = [
    [
      'only project.json on disk has B',
      [SCHEMA_A],
      (world) => world.writeEntries([SCHEMA_A, SCHEMA_B]),
      SCHEMA_B,
      FILES_OF_SCHEMA_B,
    ],
    // `b.json` holds the id of A, so the lost entry of B is not written; the window still has B
    [
      'only the project in memory has B',
      [SCHEMA_A, SCHEMA_B],
      (world) => world.writeEntries([SCHEMA_A]),
      null,
      FILES_OF_SCHEMA_B,
    ],
    [
      'project.json is gone',
      [SCHEMA_A, SCHEMA_B],
      (world) => world.storage.inner.remove(world.manifest),
      SCHEMA_B,
      FILES_OF_SCHEMA_B,
    ],
    [
      // The files to remove are those of the path on disk, where each file is with its own schema
      'the paths are swapped in project.json, not in memory',
      [SCHEMA_A, SCHEMA_B],
      (world) =>
        world.writeEntries([
          [SCHEMA_A[0], SCHEMA_B[1]],
          [SCHEMA_B[0], SCHEMA_A[1]],
        ]),
      ['sch_b', 'schemas/a.json'],
      [SHEET_FILE_A, CONTRACTS_PATH_A, 'b.contracts.json'],
    ],
    ['200 schemas, B is the first', many(true), async () => {}, SCHEMA_B, FILES_OF_SCHEMA_B],
    ['200 schemas, B is the last', many(false), async () => {}, SCHEMA_B, FILES_OF_SCHEMA_B],
  ];

  it.each(
    states.map(
      ([label, inMemory, onDisk, entryB, left]) =>
        [label, { inMemory, onDisk, entryB, left }] as const,
    ),
  )('%s', async (_label, { inMemory, onDisk, entryB, left }) => {
    const world = await createWorld('memory', inMemory, SWAPPED);
    const project = await world.inMemory();

    await onDisk(world);
    const done = await world.drop('sch_a', project);
    const entries = await world.entries();

    expect(entries.filter(([id]) => id === 'sch_b')).toEqual(entryB === null ? [] : [entryB]);
    expect(done.manifest.schemas.map((entry) => entry.id)).toContain('sch_b');
    expect(entries).toHaveLength(entryB === null ? 0 : Math.max(inMemory.length - 1, 1));
    await world.expectOnly(pick(SWAPPED, left));
  });
});

describe('the id of a live schema keeps the file, whichever key holds it', () => {
  const contractsPathX = 'x.contracts.json';

  it.each<[string, string, object]>([
    [SHEET_FILE_A, SHEET_FILE_A, { schemaId: 'sch_b' }],
    [SHEET_FILE_A, SHEET_FILE_A, { id: 'sch_a', schemaId: 'sch_b' }],
    [SHEET_FILE_A, SHEET_FILE_A, { id: 'sch_gone', schemaId: 'sch_b' }],
    [SHEET_FILE_A, SHEET_FILE_A, { id: 'sch_b', schemaId: 'sch_a' }],
    [SHEET_FILE_A, CONTRACTS_PATH_A, { id: 'sch_b' }],
    [SHEET_FILE_A, CONTRACTS_PATH_A, { schemaId: 'sch_a', id: 'sch_b' }],
    [SHEET_FILE_A, CONTRACTS_PATH_A, { schemaId: 'sch_gone', id: 'sch_b' }],
    [contractsPathX, contractsPathX, { schemaId: 'sch_b' }],
  ])('the entry has %s, in %s there is %j', async (schemaFile, where, keys) => {
    const contractsFile =
      schemaFile === contractsPathX ? 'x.contracts.contracts.json' : CONTRACTS_PATH_A;
    const text = JSON.stringify({ formatVersion: 1, ...keys });
    const files: Files = {
      ...OWN_FILE_B,
      [schemaFile]: where === schemaFile ? text : sheetOf('sch_a'),
      [contractsFile]: where === contractsFile ? text : contractsOf('sch_a'),
    };
    const world = await createWorld(
      'memory',
      [['sch_a', `schemas/${schemaFile}`], SCHEMA_B],
      files,
    );

    await world.drop();
    await world.expectOnly(pick(files, [where, ...Object.keys(OWN_FILE_B)]));
  });
});

describe('a path a live schema holds is neither read nor removed', () => {
  const gone = { [SHEET_FILE_A]: sheetOf('sch_a') };
  const untouched = async (world: World): Promise<void> => {
    expect(await world.storage.inner.readText(world.path(SHEET_FILE_A))).toBe(gone[SHEET_FILE_A]);
    expect(world.touching(SHEET_FILE_A)).toEqual([]);
  };

  it('project.json on disk has D with this file instead of A', async () => {
    const world = await createWorld('memory', [SCHEMA_A, SCHEMA_B], { ...OWN_FILE_B, ...gone });
    const project = await world.inMemory();

    await world.writeEntries([['sch_d', 'schemas/a.json'], SCHEMA_B]);
    await world.drop('sch_a', project);
    expect(await world.entries()).toContainEqual(['sch_d', 'schemas/a.json']);
    await untouched(world);
  });

  it('the file of B is schemas/A.json', async () => {
    const files = { ...gone, 'A.json': sheetOf('sch_b') };
    const world = await createWorld('memory', [SCHEMA_A, ['sch_b', 'schemas/A.json']], files);

    await world.drop();
    await untouched(world);
    await world.expectOnly(files);
  });

  it('a.json and b.json have one fileId', async () => {
    // Both are schemas of A: only the fileId keeps a.json
    const files = { ...gone, 'b.json': sheetOf('sch_a') };
    const world = await createWorld('memory, an id for every file', [SCHEMA_A, SCHEMA_B], files);

    (world.storage.inner as MemoryWithIds).sameAs.set(
      world.path(SHEET_FILE_A),
      world.path('b.json'),
    );
    await world.drop();
    await untouched(world);
  });

  it('on a disk b.json is a hard link of a.json', async () => {
    const world = await createWorld('disk', [SCHEMA_A, SCHEMA_B], gone);

    await fs.link(world.path(SHEET_FILE_A), world.path('b.json'));
    await world.drop();
    await untouched(world);
    await world.expectOnly({ ...gone, 'b.json': gone[SHEET_FILE_A]! });
  });
});
