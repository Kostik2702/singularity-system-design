// SSD-835 (tester): schemas taken out of a project past the window that holds it. X, Y, Z and V as the ticket names
// them. Files are put, taken and compared past the application; what is expected comes from the ticket.
import { shop } from '@tests/storage/other-branch/support';
import type { Kind } from '@tests/storage/other-branch/support';
import type { Seed, World } from './support';
import { schemaOf, text } from './support';

export { KINDS, cleanup } from '@tests/storage/other-branch/support';
export type { Kind } from '@tests/storage/other-branch/support';

export const X: Seed = { id: 'sch_x', name: 'Заказы', file: 'schemas/x.json' };
export const Y: Seed = { id: 'sch_y', name: 'Оплата', file: 'schemas/y.json' };
export const Z: Seed = { id: 'sch_z', name: 'Доставка', file: 'schemas/z.json' };
export const V: Seed = { id: 'sch_v', name: 'Возвраты', file: 'schemas/v.json' };
/** Another schema, not of the window. */
export const Q: Seed = { id: 'sch_q', name: 'Чужая', file: 'schemas/y.json' };
export const MANIFEST = 'project.json';
export const contractsAt = (one: Seed): string => one.file.replace(/\.json$/, '.contracts.json');

export const world = (kind: Kind, seeds: readonly Seed[] = [X, Y, Z, V]): Promise<World> =>
  shop(kind, seeds);

export const dropEntry = (w: World, ...gone: Seed[]): Promise<void> =>
  w.edit((all) => all.filter((e) => !gone.some((one) => one.id === e.id)));
/** «Убрали»: the entry and the file of the sheet; the contracts, not committed as a rule, stay. */
export async function take(w: World, ...gone: Seed[]): Promise<void> {
  await dropEntry(w, ...gone);

  for (const one of gone) {
    await w.remove(one.file);
  }
}

/** Another schema at the path of `place`, with an entry of its own when `listed`. */
export async function occupy(w: World, place: Seed, by: Seed = Q, listed = true): Promise<void> {
  await w.put(place.file, text(schemaOf(by.id, by.name)));

  if (listed) {
    await w.edit((all) => [
      ...all.filter((e) => e.id !== place.id),
      { id: by.id, name: by.name, file: place.file },
    ]);
  }
}

export const idsOnDisk = async (w: World): Promise<string[]> =>
  (await w.entries()).map((e) => e.id);
