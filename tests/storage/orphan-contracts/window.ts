// A project whose sheet of A was replaced with a contracts file, seen from a window that still has A in memory.
import { SCHEMA_A, SCHEMA_B, SCHEMA_D, contracts, shop } from '@tests/storage/foreign-file/support';
import { ok } from '@tests/storage/stale-project/support';
import type { Seed, Window, World } from '@tests/storage/stale-project/support';

export { SCHEMA_A, SCHEMA_B, SCHEMA_D };

export const SHEET = SCHEMA_A.file;
export const CONTRACTS_PATH = 'schemas/a.contracts.json';
export const NEXT = 'schemas/a-2.json';
export const MANIFEST = 'project.json';
/** Of a schema the project does not have. */
export const ORPHAN = contracts('sch_gone');
export const SCHEMA_E: Seed = { id: 'sch_e', name: 'Возвраты', file: 'schemas/e.json' };

export function dropEntry(world: World, id = SCHEMA_A.id): Promise<void> {
  return world.edit((all) => all.filter((entry) => entry.id !== id));
}

export interface Shop {
  world: World;
  /** The window that has A in memory. */
  one: Window;
}

/** The window read the project, then `content` got in place of the sheet of A; `null`: nothing did. */
export async function openOver(content: string | null, sheet = SHEET): Promise<Shop> {
  const world = await shop([{ ...SCHEMA_A, file: sheet }, SCHEMA_B, SCHEMA_D, SCHEMA_E]);
  const one = await world.open();

  if (content === null) {
    await world.remove(sheet);
  } else {
    await world.put(sheet, content);
  }

  return { world, one };
}

/** A is deleted from another window, and the file in place of its sheet was left. */
export async function deleteElsewhere({ world }: Shop): Promise<void> {
  const two = await world.open();

  ok(await two.drop(SCHEMA_A.id));
}

export async function copies(world: World): Promise<string[]> {
  return (await world.names()).filter((name) => name.includes('.bak.'));
}
