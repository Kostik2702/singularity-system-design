// The screen of a project over a folder that another program changes. The schema X is open, its contracts are loaded,
// and its edge `e_1` has one contract whose responsibility a reversal turns round.
import { expect, vi } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { SCHEMA_X, SCHEMA_Z, memoryWorld } from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';
import { docOf } from '@tests/editor/stale-project/move';
import { CONTRACTS_PATH_X, callsOf, readersOf } from './disk';
import { putSeeds } from './seeds';
import { answersOf, handsOf, waitUntil } from './session';

export { CONTRACTS_PATH_X, waitUntil };

export async function createStage(
  options: {
    autosave?: boolean;
    seeds?: Seed[];
    wrap?: (storage: StorageAdapter, world: World) => StorageAdapter;
  } = {},
) {
  const seeds = options.seeds ?? [SCHEMA_X, SCHEMA_Z];
  const world = await memoryWorld(seeds);

  await putSeeds(world, seeds);
  const { storage, project } = await world.open();
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage: options.wrap?.(storage, world) ?? storage,
    initial: project,
    isAutosaveOn: () => options.autosave ?? false,
    onLeave,
  });

  session.start();
  await waitUntil(() => expect(session.getSnapshot().session).not.toBeNull());

  return {
    world,
    storage,
    session,
    onLeave,
    ...handsOf(session),
    ...answersOf(session),
    ...readersOf(world),
    ...callsOf(storage, world.dir),
  };
}

export type Stage = Awaited<ReturnType<typeof createStage>>;

/** The stage with the contracts loaded, edited and saved once by this window. */
export async function edited(options: Parameters<typeof createStage>[0] = {}): Promise<Stage> {
  const stage = await createStage(options);

  await stage.open().contracts.enter();
  stage.retitle('loaded');
  await stage.save();
  expect(stage.status()).toBe('saved');
  expect(await stage.titleOnDisk()).toBe('loaded');
  stage.storage.log = [];

  return stage;
}

export function expectSaved(stage: Stage) {
  expect(stage.error()).toBeUndefined();
  expect(stage.status()).toBe('saved');
  expect(stage.open().persistence.hasUnsavedChanges()).toBe(false);
}

export async function openSchemaX(stage: Stage) {
  stage.session.select(SCHEMA_X.id);
  await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_X.id));
  await stage.open().contracts.enter();
  expect(docOf(stage)).not.toBeNull();
}
