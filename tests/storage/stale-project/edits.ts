import type { Window, World, Seed } from './support';
import { SCHEMA_X, SCHEMA_A, SCHEMA_B } from './support';

export type WindowAct = (one: Window) => Promise<{ ok: boolean }>;

export function dropSchemaXEntry(world: World) {
  return world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
}

export function dropEntries(world: World, ...gone: Seed[]): Promise<void> {
  return world.edit((all) => all.filter((entry) => !gone.some((one) => one.id === entry.id)));
}

export async function swapSchemaFiles(world: World) {
  await world.swap(SCHEMA_A.file, SCHEMA_B.file);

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
}
