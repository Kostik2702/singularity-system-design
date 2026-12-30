// SSD-796 (tester): a project whose project.json has several entries of one schema file. X, Z and Y as the ticket names
// them: X and Y point at `schemas/x.json`, "the shared file". Files are put and read past the application, the bytes
// compared as latin-1; the expectations of the suites are those of the ticket, never taken from the code under test.
import { expect } from 'vitest';
import type { Kind } from '@tests/storage/other-branch/support';
import { shop } from '@tests/storage/other-branch/support';
import { contractsOf, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed, Window, World } from '@tests/storage/stale-project/support';

export {
  KINDS,
  bytesAt,
  cleanup,
  copies,
  copyNames,
  latin,
  putBytes,
} from '@tests/storage/other-branch/support';
export type { Kind } from '@tests/storage/other-branch/support';

export const SHARED = 'schemas/x.json';
export const PLACE = 'schemas/x.contracts.json';
export const SCHEMA_X: Seed = { id: 'sch_x', name: 'Заказы', file: SHARED, contracts: false };
export const SCHEMA_Z: Seed = {
  id: 'sch_z',
  name: 'Доставка',
  file: 'schemas/z.json',
  contracts: false,
};
export const SCHEMA_Y: Seed = { id: 'sch_y', name: 'Оплата', file: SHARED, contracts: false };
/** One more schema with an id and a file of its own. */
export function createSeed(id: string, name: string, file = `schemas/${id}.json`): Seed {
  return {
    id,
    name,
    file,
    contracts: false,
  };
}

export function entryOf({ id, file, name, more }: Seed) {
  return { id, file, name, ...more };
}

/** The sheet of a schema: another name than in project.json, and a node of its own. */
export function sheet(one: Pick<Seed, 'id'>, more: object = {}): string {
  return toJsonText({ ...schemaOf(one.id, 'Старое'), ...more });
}

export function setEntries(world: World, seeds: readonly Seed[]): Promise<void> {
  return world.edit(() => seeds.map(entryOf) as never);
}

export interface Shop {
  kind?: Kind;
  /** The entries of project.json, in order. */
  entries?: readonly Seed[];
  /** What lies in the shared file: the sheet of a schema, or a text; `null`: no file. */
  inside?: Pick<Seed, 'id'> | string | null;
}
export async function put(
  world: World,
  inside: Shop['inside'],
  relativePath = SHARED,
): Promise<void> {
  if (inside === null || inside === undefined) {
    await world.remove(relativePath);
  } else {
    await world.put(relativePath, typeof inside === 'string' ? inside : sheet(inside));
  }
}

/** «Shop» as the ticket describes it: broken from the start, no contracts. */
export async function broken({
  kind = 'memory',
  entries = [SCHEMA_X, SCHEMA_Z, SCHEMA_Y],
  inside = SCHEMA_Y,
}: Shop = {}) {
  const world = await shop(kind, entries);

  for (const one of entries) {
    if (one.file !== SHARED) {
      await world.put(one.file, sheet(one));
    }
  }

  await put(world, inside);

  return world;
}

/** The window was open while project.json had one entry of the file, that of `held`; the other came afterwards. */
export async function openedBefore(
  held: Seed,
  inside: Seed,
): Promise<{ world: World; one: Window }> {
  const world = await broken({
    entries: held === SCHEMA_X ? [SCHEMA_X, SCHEMA_Z] : [SCHEMA_Z, SCHEMA_Y],
    inside: held,
  });
  const one = await world.open();

  await setEntries(world, [SCHEMA_X, SCHEMA_Z, SCHEMA_Y]);
  await put(world, inside);

  return { world, one };
}

/** Contracts beside each schema of `seeds` that has a file of its own name. */
export async function putContracts(world: World, one: Seed): Promise<void> {
  return world.put(one.file.replace(/\.json$/, '.contracts.json'), toJsonText(contractsOf(one.id)));
}

export async function ids(world: World): Promise<string[]> {
  return (await world.entries()).map((entry) => entry.id);
}

export function idsIn(one: Window): string[] {
  return one.project.manifest.schemas.map((entry) => entry.id);
}

export function namesIn(one: Window): string[] {
  return one.project.manifest.schemas.map((entry) => entry.name);
}

/** `changed`: the files that are not as they were, new and removed ones too; every other one is whole. */
export function changedOf(before: Record<string, string>, after: Record<string, string>): string[] {
  const all = new Set([...Object.keys(before), ...Object.keys(after)]);

  return [...all].filter((name) => before[name] !== after[name]).sort();
}

export async function onePathEach(world: World): Promise<void> {
  const files = (await world.entries()).map((entry) => entry.file);

  expect(new Set(files).size, files.join()).toBe(files.length);
}
