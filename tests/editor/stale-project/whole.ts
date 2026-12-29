// SSD-877 (tester): what the scenarios of a schema saved whole share: the mishap that leaves X without a file of its
// own, the pair of files compared with the window, and the calls of one save that may fail.
import { expect } from 'vitest';
import { StorageError } from '../../../src/storage/errors';
import { contractsFileOf } from '../../../src/storage/projects';
import type { Op } from '../../storage/stale-project/support';
import {
  OF_Y,
  X,
  Z,
  contractsOf,
  namesake,
  part,
  schemaOf,
  text,
} from '../../storage/stale-project/support';
import { Meddler } from '../../storage/stale-project/meddler';
import { docOf, jsonAt, reopened } from './move';
import { edited, stage } from './stage';
import type { Stage } from './stage';

export const OWN = 'schemas/x-sch-x.json';
export const OWN_C = 'schemas/x-sch-x.contracts.json';
export const THIRD = text(schemaOf('sch_third', 'third', 'T'));
export const THIRD_C = text(contractsOf('sch_third'));
export const MARKS = '<<<<<<< ours\n{\n=======\n';

/** The next call of `op` on the path fails, the ones after it do not. */
export const failOnce = (s: Stage, op: Op, ends: string) =>
  s.st.before(op, ends, 1, () => {
    throw new StorageError('io', `broken ${op}: ${ends}`, { path: ends });
  });
export const fileInWindow = (s: Stage) =>
  s.session.getSnapshot().project.manifest.schemas.find((e) => e.id === X.id)?.file;
export const filesOfY = async (s: Stage) => part(await s.w.snap(), OF_Y);

/** Y took the place of X, Z is renamed, and the folder is not read once (`forever`: from now on). */
export async function mishap(
  options: {
    autosave?: boolean;
    loaded?: boolean;
    lying?: Record<string, string>;
    trouble?: 'once' | 'forever' | 'none';
  } = {},
) {
  const { loaded = true, autosave = false, lying = {}, trouble = 'once' } = options;
  const s = loaded ? await edited({ autosave }) : await stage({ autosave });

  await namesake(s.w);

  for (const [file, content] of Object.entries(lying)) {
    await s.w.put(file, content);
  }

  const yours = await filesOfY(s);

  if (trouble === 'once') {
    failOnce(s, 'list', 'schemas');
  }

  if (trouble === 'forever') {
    s.st.break('list', 'schemas');
  }

  expect(await s.session.rename(Z.id, 'New')).toEqual({ ok: true });
  expect(await s.w.fileOf(X.id)).toBeUndefined();

  return { s, yours };
}

/** "Saved" is true: the entry names `file`, both files say what the window holds, and nothing was copied. */
export async function isWhole(s: Stage, file = X.file): Promise<void> {
  expect(s.status()).toBe('saved');
  await liesWhole(s, file);
}

export async function liesWhole(s: Stage, file = X.file): Promise<void> {
  expect(await s.w.fileOf(X.id)).toBe(file);
  const { schema } = s.editor();
  const sheet = await jsonAt(s, file);

  expect(sheet.id).toBe(X.id);
  expect(sheet.edges[0]!.from).toEqual(schema.edges[0]!.from);
  expect(sheet.layout.nodes.n_1).toEqual(schema.layout.nodes.n_1);
  const doc = docOf(s);

  expect(doc).not.toBeNull();
  const contracts = await jsonAt(s, contractsFileOf(file));

  expect(contracts).toEqual(doc);
  // the arrow and the responsible end look one way
  const forward = sheet.edges[0]!.from.node === 'n_1';

  expect(contracts.edges.e_1[0]!.responsibility).toEqual(forward ? { from: 'A' } : { to: 'A' });
  expect(await s.copies()).toEqual([]);
}

/** The project opened by a new start: X and its contracts load. Asked last: the opening tidies the folder. */
export async function opensAnew(s: Stage): Promise<void> {
  const doc = docOf(s);
  const again = await reopened(s);

  expect(again.schema).toMatchObject({ ok: true, value: { id: X.id } });
  expect(again.contracts).toMatchObject({ ok: true, value: { kind: 'ours', doc } });
}

export async function erase(s: Stage, files: readonly string[]): Promise<void> {
  for (const file of files) {
    await s.w.remove(file);
  }
}

/** `edited` with every call of the window numbered. */
export async function counted(autosave = false) {
  let m!: Meddler;
  const s = await edited({ autosave, wrap: (tap, w) => (m = new Meddler(tap, w.dir)) });

  return { s, m };
}
