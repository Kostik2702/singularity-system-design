// @vitest-environment node
// The entry of X is corrected, comes back, is given away or is deleted between the two reads of project.json of one
// operation, on every storage.
import { afterEach } from 'vitest';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import { createDiskBackend } from '@tests/storage/support';
import { type Moment } from '@/storage/testing/write-moments';
import { SCHEMA_X, SCHEMA_Z, makeWorld, memoryWorld } from '@tests/storage/stale-project/support';
import type { RawEntry, Seed, Window, World } from '@tests/storage/stale-project/support';

const cleanups: (() => Promise<void>)[] = [];

/** A disk world leaves its folder behind: the test file that calls this removes it after every test. */
export function removeWorldsAfterEach(): void {
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) {
      await cleanup();
    }
  });
}

export const KINDS = ['memory', 'memory with fileId', 'tauri adapter', 'disk'] as const;

type Kind = (typeof KINDS)[number];

export async function createWorld(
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

export const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
export const TWO = 'schemas/x-2.json';
export const MOVED = 'schemas/moved.json';
export const MOVED_CONTRACTS_PATH = 'schemas/moved.contracts.json';

/**
 * Runs `act` once inside the next operation: right before its write of `file`, or right after it (at the second read).
 */
export function during(
  one: Window,
  { when, file }: Moment,
  act: () => Promise<unknown>,
): () => number {
  let fired = 0;
  const run = async (): Promise<void> => {
    await act();
    fired += 1;
  };

  if (when === 'before the write') {
    one.storage.before({ op: 'writeText', ends: file, nth: 1 }, run);
  } else {
    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, run);
  }

  return () => fired;
}

export function point(world: World, file: string) {
  return world.edit((all) =>
    all.map((listedEntry) =>
      listedEntry.id === SCHEMA_X.id ? { ...listedEntry, file } : listedEntry,
    ),
  );
}

export async function carry(world: World): Promise<void> {
  // The file of the other program differs from what the window had: what a repeat keeps is that of moved.json
  await world.move(SCHEMA_X.file, MOVED);
  await world.move(CONTRACTS_PATH_X, MOVED_CONTRACTS_PATH);
  await point(world, MOVED);
}

export async function entryOfX(world: World): Promise<RawEntry | undefined> {
  return (await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);
}

export function reads(one: Window): number {
  return one.storage.log.filter(
    (call) => call.op === 'readText' && call.path.endsWith('project.json'),
  ).length;
}

export function saveByWindow(one: Window): Promise<{ ok: boolean }> {
  return one.save(SCHEMA_X.id, 'edit');
}

export function renameByWindow(one: Window): Promise<{ ok: boolean }> {
  return one.rename(SCHEMA_X.id, 'New');
}

export function writeContractsByWindow(one: Window): Promise<{ ok: boolean }> {
  return one.contracts(SCHEMA_X.id, '/edit');
}

export function startOverByWindow(one: Window): Promise<{ ok: boolean }> {
  return one.startOver(SCHEMA_X.id);
}
