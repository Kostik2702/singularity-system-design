// The session of a project over a storage in memory, whose files are changed past the window.
import { expect, vi } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import type { Seed, World } from '@tests/storage/stale-project/support';
import { SCHEMA_A, shop } from '@tests/storage/foreign-file/support';

export const PATH = '/work/proj/schemas/a.json';

export function until(check: () => void) {
  return vi.waitFor(check, { timeout: 6000, interval: 5 });
}

interface RoomOptions {
  seeds?: Seed[];
  isAutosaveOn?: boolean;
}

/** The session of the three schemas of the shop, A open. */
export async function start(
  prepare?: (world: World) => Promise<unknown>,
  { seeds, isAutosaveOn = false }: RoomOptions = {},
) {
  const world = await shop(seeds);

  await prepare?.(world);
  const { storage, project } = await world.open();
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => isAutosaveOn,
    onLeave,
  });

  session.start();
  const openId = () => session.getSnapshot().session?.schemaId ?? null;

  await until(() => expect(openId()).toBe(SCHEMA_A.id));

  return {
    world,
    storage,
    session,
    onLeave,
    openId,
    notice: () => session.getSnapshot().notice,
    async choose(id: string) {
      session.select(id);
      await until(() => expect(openId()).toBe(id));
    },
    list: () => session.getSnapshot().project.manifest.schemas.map((entry) => entry.id),
    remove: (id: string) => session.remove(id),
  };
}

export type SessionRoom = Awaited<ReturnType<typeof start>>;
