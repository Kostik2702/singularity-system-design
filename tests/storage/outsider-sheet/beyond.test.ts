// @vitest-environment node
// Chains around a sheet of a schema outside the project: names the file system takes for one, a sheet that comes in the
// middle of a deletion, several deletions in a row, and a save of the deleted schema that waits in the queue.
import { afterEach, describe, expect, it } from 'vitest';
import type { KeptFile } from '@/common/types/storage/projects/project';
import { deleteSchema } from '@/storage/projects';
import { SCHEMA_A, SCHEMA_B, SCHEMA_D, whole } from '@tests/storage/foreign-file/support';
import { KINDS, cleanup, shop } from '@tests/storage/other-branch/support';
import { backupCopies } from '@tests/storage/stale-project/observe';
import { at, contractsOf, ok, textAt, toJsonText } from '@tests/storage/stale-project/support';
import type { Window } from '@tests/storage/stale-project/support';

afterEach(cleanup);

const LEFT = whole('sch_z', 'Чужая');
const CONTRACTS = 'schemas/a.contracts.json';

/** Deletes the schema from the window; gives what was told. */
async function dropTold(one: Window, id: string): Promise<KeptFile[]> {
  const told: KeptFile[] = [];
  const done = await deleteSchema({ adapter: one.storage, project: one.project }, id, {
    ...at,
    onKept: (file) => told.push(file),
  });

  one.project = ok(done);

  return told;
}

describe.each(KINDS)('[%s] the entry and the file spell one name in two ways', (kind) => {
  it.each([
    ['the case of letters', { inEntry: 'schemas/A.json', onDisk: 'schemas/a.json' }],
    [
      'a letter of one sign and of two',
      { inEntry: 'schemas/caf\u00E9.json', onDisk: 'schemas/cafe\u0301.json' },
    ],
  ])('%s: the sheet outside the project stays', async (_, { inEntry, onDisk }) => {
    const world = await shop(kind, [{ ...SCHEMA_A, file: inEntry, hasContracts: false }, SCHEMA_B]);
    const one = await world.open();

    await world.remove(inEntry);
    await world.put(onDisk, LEFT);
    // A file system that tells the two names apart finds nothing under the name of the entry
    const isOneName = await world.has(inEntry);

    const told = await dropTold(one, SCHEMA_A.id);

    expect(told).toStrictEqual(
      isOneName ? [{ ownerId: 'sch_z', owner: 'Чужая', path: world.path(inEntry) }] : [],
    );
    expect(await textAt(world, onDisk)).toBe(LEFT);
    expect((await world.places()).map(([id]) => id)).toEqual([SCHEMA_B.id]);
  });
});

describe('another program lays the sheet in the middle of the deletion', () => {
  it.each([
    ['before project.json is written', { op: 'writeText', ends: 'project.json' }],
    ['before the sheet is read', { op: 'readBytes', ends: SCHEMA_A.file }],
  ] as const)('%s: it stays and is told of', async (_, { op, ends }) => {
    const world = await shop('memory', [SCHEMA_A, SCHEMA_B]);
    const one = await world.open();

    one.storage.before({ op, ends, nth: 1 }, () => world.put(SCHEMA_A.file, LEFT));
    const told = await dropTold(one, SCHEMA_A.id);

    expect(told.map(({ ownerId }) => ownerId)).toEqual(['sch_z']);
    expect(await textAt(world, SCHEMA_A.file)).toBe(LEFT);
    expect(await world.has(CONTRACTS)).toBe(false);
  });
});

it('a deletion waits behind a save of the same schema refused over the sheet: it stays', async () => {
  const world = await shop('memory', [SCHEMA_A, SCHEMA_B]);
  const one = await world.open();

  await world.put(SCHEMA_A.file, LEFT);
  const saving = one.save(SCHEMA_A.id, 'edit');
  const dropping = dropTold(one, SCHEMA_A.id);

  expect(await saving).toMatchObject({ ok: false, error: { code: 'schema_mismatch' } });
  expect(await dropping).toHaveLength(1);
  expect(await textAt(world, SCHEMA_A.file)).toBe(LEFT);
  expect(await world.places()).toEqual([[SCHEMA_B.id, SCHEMA_B.file]]);
  expect(await backupCopies(world)).toEqual([]);
});

it('every schema of the project is deleted, each name holding a sheet outside it', async () => {
  const world = await shop('memory', [SCHEMA_A, SCHEMA_B, SCHEMA_D]);
  const one = await world.open();
  const all = [SCHEMA_A, SCHEMA_B, SCHEMA_D];

  for (const { file, id } of all) {
    await world.put(file, whole(`${id}_branch`, `${id} of the branch`));
  }

  const before = await world.snap();
  const owners: string[] = [];

  for (const { id } of all) {
    owners.push(...(await dropTold(one, id)).map(({ owner }) => owner));
  }

  const after = await world.snap();

  expect(owners).toEqual(['sch_a of the branch', 'sch_b of the branch', 'sch_d of the branch']);
  expect(await world.places()).toEqual([]);
  expect(Object.keys(after).sort()).toEqual(
    ['project.json', ...all.map(({ file }) => file)].sort(),
  );

  for (const { file } of all) {
    expect(after[file]).toBe(before[file]);
  }
});

it('the sheet under the contracts name of a schema without contracts outlives a rename and a deletion', async () => {
  const world = await shop('memory', [{ ...SCHEMA_A, hasContracts: false }, SCHEMA_B]);
  const one = await world.open();

  await world.put(CONTRACTS, LEFT);
  ok(await one.rename(SCHEMA_A.id, 'Новое'));
  const told = await dropTold(one, SCHEMA_A.id);

  expect(told.map(({ path }) => path)).toEqual([world.path(CONTRACTS)]);
  expect(await textAt(world, CONTRACTS)).toBe(LEFT);
  expect(await world.has(SCHEMA_A.file)).toBe(false);
});

it('control: with the files in place a deletion takes both and tells of none', async () => {
  const world = await shop('memory', [SCHEMA_A, SCHEMA_B]);
  const one = await world.open();

  expect(await textAt(world, CONTRACTS)).toBe(toJsonText(contractsOf(SCHEMA_A.id)));
  expect(await dropTold(one, SCHEMA_A.id)).toEqual([]);
  expect(await world.names()).toEqual(['b.contracts.json', 'b.json']);
});
