// @vitest-environment node
// A path of X belongs to another schema by the end of the operation: what is cleaned up and which name is taken.
import { describe, expect, it, vi } from 'vitest';
import {
  SCHEMA_Q,
  SCHEMA_X,
  SCHEMA_Z,
  memoryWorld,
  ok,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { RawEntry, Window, World } from '@tests/storage/stale-project/support';
import type { WindowAct } from '@tests/storage/stale-project/edits';
import {
  removeWorldsAfterEach,
  CONTRACTS_PATH_X,
  TWO,
  during,
  carry,
  saveByWindow,
  writeContractsByWindow,
  startOverByWindow,
} from './moves';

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

describe('the contracts file of a path given away, at the moment it is cleaned up', () => {
  const taken = async (world: World) => {
    const two = await world.open();

    ok(await two.drop(SCHEMA_X.id));
    ok(await two.create('x'));
  };

  it.each<[string, boolean, (world: World, one: Window) => void]>([
    ['cannot be read', true, (_, one) => one.storage.break('readBytes', CONTRACTS_PATH_X)],
    ['cannot be removed', true, (_, one) => one.storage.break('remove', CONTRACTS_PATH_X)],
    [
      'is gone between the read and the removal',
      false,
      (world, one) =>
        one.storage.before({ op: 'remove', ends: CONTRACTS_PATH_X, nth: 1 }, () =>
          world.remove(CONTRACTS_PATH_X),
        ),
    ],
  ])('%s: written %s', async (_label, isWritten, spoil) => {
    const world = await memoryWorld();
    const one = await world.open();

    one.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, () => taken(world));
    spoil(world, one);
    expect(await one.contracts(SCHEMA_X.id, '/edit')).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten,
    });
    expect(await world.has(CONTRACTS_PATH_X)).toBe(isWritten);
  });
});

describe('the contracts path of X is of another schema and x.json is not there', () => {
  const ofSchemaQ: RawEntry = { id: SCHEMA_Q.id, file: CONTRACTS_PATH_X, name: SCHEMA_Q.name };
  const toSchemaQ = (world: World) =>
    world.edit((all) => [
      ...all.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id),
      ofSchemaQ,
    ]);

  it('a save of X takes a name whose contracts path is free, though Q has no file yet', async () => {
    const world = await memoryWorld([{ ...SCHEMA_X, hasContracts: false }, SCHEMA_Z]);
    const one = await world.open();

    await toSchemaQ(world);
    await world.remove(SCHEMA_X.file);
    ok((await saveByWindow(one)) as never);
    expect(await world.fileOf(SCHEMA_X.id)).toBe(TWO);
    ok((await writeContractsByWindow(one)) as never);
    expect((await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_Q.id)).toEqual(
      ofSchemaQ,
    );
    expect(await world.has(CONTRACTS_PATH_X)).toBe(false);
  });

  it('a save of Z: X stays in the list under a name where its contracts are its own', async () => {
    const world = await memoryWorld([{ ...SCHEMA_X, hasContracts: false }, SCHEMA_Z]);
    const one = await world.open();

    await toSchemaQ(world);
    await world.put(CONTRACTS_PATH_X, toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name)));
    await world.remove(SCHEMA_X.file);
    ok(await one.save(SCHEMA_Z.id, 'edit'));
    expect(await world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(ok(await one.loadContracts(SCHEMA_X.id))).toEqual({ kind: 'absent' });
  });

  it.each<[string, WindowAct]>([
    ['written', writeContractsByWindow],
    ['started over', startOverByWindow],
  ])(
    'the path was given to Q after the contracts of X were %s: refused, Q is whole',
    async (_label, act) => {
      const world = await memoryWorld();
      const one = await world.open();
      const content = toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'of Q'));
      const fired = during(one, { when: 'after the write', file: CONTRACTS_PATH_X }, async () => {
        await toSchemaQ(world);
        await world.put(CONTRACTS_PATH_X, content);
      });

      expect(await act(one)).toMatchObject({
        ok: false,
        error: { code: 'contracts_path_conflict' },
        isWritten: false,
      });
      expect(fired()).toBe(1);
      expect(await world.get(CONTRACTS_PATH_X)).toBe(content);
      expect((await world.entries()).map((listedEntry) => listedEntry.id)).toEqual([
        SCHEMA_Z.id,
        SCHEMA_Q.id,
      ]);
      await world.healthy();
    },
  );
});

it('the former file is left alone when another schema is inside by the end of the repeat', async () => {
  const world = await memoryWorld();
  const one = await world.open();
  const content = toJsonText(schemaOf(SCHEMA_Q.id, SCHEMA_Q.name, 'of Q'));

  during(one, { when: 'after the write', file: SCHEMA_X.file }, async () => {
    await carry(world);
    await world.put(SCHEMA_X.file, content);
    await world.edit((all) => [
      ...all,
      { id: SCHEMA_Q.id, file: SCHEMA_X.file, name: SCHEMA_Q.name },
    ]);
  });

  ok((await saveByWindow(one)) as never);
  expect(await world.markIn(SCHEMA_X.id)).toBe('edit');
  expect(await world.get(SCHEMA_X.file)).toBe(content);
  await world.healthy();
});
