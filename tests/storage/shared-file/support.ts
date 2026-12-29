// SSD-796 (tester): a project whose project.json has several entries of one schema file. X, Z and Y as the ticket names
// them: X and Y point at `schemas/x.json`, "the shared file". Files are put and read past the application, the bytes
// compared as latin-1; the expectations of the suites are those of the ticket, never taken from the code under test.
import { expect } from 'vitest';
import type { Kind } from '@tests/storage/other-branch/support';
import { shop } from '@tests/storage/other-branch/support';
import { contractsOf, schemaOf, text } from '@tests/storage/stale-project/support';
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
export const X: Seed = { id: 'sch_x', name: 'Заказы', file: SHARED, contracts: false };
export const Z: Seed = { id: 'sch_z', name: 'Доставка', file: 'schemas/z.json', contracts: false };
export const Y: Seed = { id: 'sch_y', name: 'Оплата', file: SHARED, contracts: false };
/** One more schema with an id and a file of its own. */
export const seed = (id: string, name: string, file = `schemas/${id}.json`): Seed => ({
  id,
  name,
  file,
  contracts: false,
});

export const entryOf = ({ id, file, name, more }: Seed) => ({ id, file, name, ...more });
/** The sheet of a schema: another name than in project.json, and a node of its own. */
export const sheet = (one: Pick<Seed, 'id'>, more: object = {}): string =>
  text({ ...schemaOf(one.id, 'Старое'), ...more });
export const setEntries = (w: World, seeds: readonly Seed[]): Promise<void> =>
  w.edit(() => seeds.map(entryOf) as never);

export interface Shop {
  kind?: Kind;
  /** The entries of project.json, in order. */
  entries?: readonly Seed[];
  /** What lies in the shared file: the sheet of a schema, or a text; `null`: no file. */
  inside?: Pick<Seed, 'id'> | string | null;
}
export const put = async (w: World, inside: Shop['inside'], rel = SHARED): Promise<void> => {
  if (inside === null || inside === undefined) {
    await w.remove(rel);
  } else {
    await w.put(rel, typeof inside === 'string' ? inside : sheet(inside));
  }
};

/** «Shop» as the ticket describes it: broken from the start, no contracts. */
export async function broken({ kind = 'memory', entries = [X, Z, Y], inside = Y }: Shop = {}) {
  const w = await shop(kind, entries);

  for (const one of entries) {
    if (one.file !== SHARED) {
      await w.put(one.file, sheet(one));
    }
  }

  await put(w, inside);

  return w;
}

/** The window was open while project.json had one entry of the file, that of `held`; the other came afterwards. */
export async function openedBefore(held: Seed, inside: Seed): Promise<{ w: World; one: Window }> {
  const w = await broken({ entries: held === X ? [X, Z] : [Z, Y], inside: held });
  const one = await w.open();

  await setEntries(w, [X, Z, Y]);
  await put(w, inside);

  return { w, one };
}

/** Contracts beside each schema of `seeds` that has a file of its own name. */
export const putContracts = async (w: World, one: Seed): Promise<void> =>
  w.put(one.file.replace(/\.json$/, '.contracts.json'), text(contractsOf(one.id)));

export const ids = async (w: World): Promise<string[]> => (await w.entries()).map((e) => e.id);
export const idsIn = (one: Window): string[] => one.project.manifest.schemas.map((e) => e.id);
export const namesIn = (one: Window): string[] => one.project.manifest.schemas.map((e) => e.name);

/** `changed`: the files that are not as they were, new and removed ones too; every other one is whole. */
export function changedOf(before: Record<string, string>, after: Record<string, string>): string[] {
  const all = new Set([...Object.keys(before), ...Object.keys(after)]);

  return [...all].filter((name) => before[name] !== after[name]).sort();
}

export async function onePathEach(w: World): Promise<void> {
  const files = (await w.entries()).map((e) => e.file);

  expect(new Set(files).size, files.join()).toBe(files.length);
}
