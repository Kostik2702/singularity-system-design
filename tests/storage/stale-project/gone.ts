// SSD-835 (tester): schemas taken out of a project past the window that holds it. X, Y, Z and V as the ticket names
// them. Files are put, taken and compared past the application; what is expected comes from the ticket.
import { shop } from '@tests/storage/other-branch/support';
import type { Kind } from '@tests/storage/other-branch/support';
import type { Seed, World } from './support';
import { schemaOf, toJsonText } from './support';

export { KINDS, cleanup } from '@tests/storage/other-branch/support';
export type { Kind } from '@tests/storage/other-branch/support';

export const SCHEMA_X: Seed = { id: 'sch_x', name: 'Заказы', file: 'schemas/x.json' };
export const SCHEMA_Y: Seed = { id: 'sch_y', name: 'Оплата', file: 'schemas/y.json' };
export const SCHEMA_Z: Seed = { id: 'sch_z', name: 'Доставка', file: 'schemas/z.json' };
export const SCHEMA_V: Seed = { id: 'sch_v', name: 'Возвраты', file: 'schemas/v.json' };
/** Another schema, not of the window. */
export const SCHEMA_Q: Seed = { id: 'sch_q', name: 'Чужая', file: 'schemas/y.json' };
export const MANIFEST = 'project.json';
export function contractsAt(one: Seed): string {
  return one.file.replace(/\.json$/, '.contracts.json');
}

export function createWorld(
  kind: Kind,
  seeds: readonly Seed[] = [SCHEMA_X, SCHEMA_Y, SCHEMA_Z, SCHEMA_V],
): Promise<World> {
  return shop(kind, seeds);
}

export function dropEntry(world: World, ...gone: Seed[]): Promise<void> {
  return world.edit((all) => all.filter((entry) => !gone.some((one) => one.id === entry.id)));
}

/** «Убрали»: the entry and the file of the sheet; the contracts, not committed as a rule, stay. */
export async function take(world: World, ...gone: Seed[]): Promise<void> {
  await dropEntry(world, ...gone);

  for (const one of gone) {
    await world.remove(one.file);
  }
}

/** Another schema at the path of `place`, with an entry of its own when `isListed`. */
export async function occupy(
  world: World,
  place: Seed,
  { by = SCHEMA_Q, isListed = true }: { by?: Seed; isListed?: boolean } = {},
): Promise<void> {
  await world.put(place.file, toJsonText(schemaOf(by.id, by.name)));

  if (isListed) {
    await world.edit((all) => [
      ...all.filter((entry) => entry.id !== place.id),
      { id: by.id, name: by.name, file: place.file },
    ]);
  }
}

export async function idsOnDisk(world: World): Promise<string[]> {
  return (await world.entries()).map((entry) => entry.id);
}
