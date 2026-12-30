// What the scenarios of a schema saved whole share: the mishap that leaves X without a file of its own, the pair of
// files compared with the window, and the calls of one save that may fail.
import { expect } from 'vitest';
import { StorageError } from '@/storage/errors';
import { contractsFileOf } from '@/storage/projects';
import type { Op } from '@tests/storage/stale-project/support';
import {
  OF_Y,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  namesake,
  part,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { Meddler } from '@tests/storage/stale-project/meddler';
import { docOf, jsonAt, reopened } from './move';
import { edited, createStage } from './stage';
import type { Stage } from './stage';

export const OWN = 'schemas/x-sch-x.json';
export const OWN_CONTRACTS_PATH = 'schemas/x-sch-x.contracts.json';
export const THIRD = toJsonText(schemaOf('sch_third', 'third', 'T'));
export const THIRD_CONTRACTS = toJsonText(contractsOf('sch_third'));
export const MARKS = '<<<<<<< ours\n{\n=======\n';

/** The next call of `op` on the path fails, the ones after it do not. */
export function failOnce(stage: Stage, op: Op, ends: string) {
  stage.storage.before({ op, ends, nth: 1 }, () => {
    throw new StorageError('io', `broken ${op}: ${ends}`, { path: ends });
  });
}

export function fileInWindow(stage: Stage) {
  return stage.session
    .getSnapshot()
    .project.manifest.schemas.find((entry) => entry.id === SCHEMA_X.id)?.file;
}

export async function filesOfY(stage: Stage) {
  return part(await stage.world.snap(), OF_Y);
}

/** Y took the place of X, Z is renamed, and the folder is not read once (`forever`: from now on). */
export async function mishap(
  options: {
    autosave?: boolean;
    isLoaded?: boolean;
    lying?: Record<string, string>;
    trouble?: 'once' | 'forever' | 'none';
  } = {},
) {
  const { isLoaded = true, autosave = false, lying = {}, trouble = 'once' } = options;
  const stage = isLoaded ? await edited({ autosave }) : await createStage({ autosave });

  await namesake(stage.world);

  for (const [file, content] of Object.entries(lying)) {
    await stage.world.put(file, content);
  }

  const yours = await filesOfY(stage);

  if (trouble === 'once') {
    failOnce(stage, 'list', 'schemas');
  }

  if (trouble === 'forever') {
    stage.storage.break('list', 'schemas');
  }

  expect(await stage.session.rename(SCHEMA_Z.id, 'New')).toEqual({ ok: true });
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();

  return { stage, yours };
}

/** "Saved" is true: the entry names `file`, both files say what the window holds, and nothing was copied. */
export async function expectSavedWhole(stage: Stage, file = SCHEMA_X.file): Promise<void> {
  expect(stage.status()).toBe('saved');
  await expectWholeOnDisk(stage, file);
}

export async function expectWholeOnDisk(stage: Stage, file = SCHEMA_X.file): Promise<void> {
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(file);
  const { schema } = stage.editor();
  const sheet = await jsonAt(stage, file);

  expect(sheet.id).toBe(SCHEMA_X.id);
  expect(sheet.edges[0]!.from).toEqual(schema.edges[0]!.from);
  expect(sheet.layout.nodes.n_1).toEqual(schema.layout.nodes.n_1);
  const doc = docOf(stage);

  expect(doc).not.toBeNull();
  const contracts = await jsonAt(stage, contractsFileOf(file));

  expect(contracts).toEqual(doc);
  // the arrow and the responsible end look one way
  const isForward = sheet.edges[0]!.from.node === 'n_1';

  expect(contracts.edges.e_1[0]!.responsibility).toEqual(isForward ? { from: 'A' } : { to: 'A' });
  expect(await stage.copies()).toEqual([]);
}

/** The project opened by a new start: X and its contracts load. Asked last: the opening tidies the folder. */
export async function expectOpensAnew(stage: Stage): Promise<void> {
  const doc = docOf(stage);
  const again = await reopened(stage);

  expect(again.schema).toMatchObject({ ok: true, value: { id: SCHEMA_X.id } });
  expect(again.contracts).toMatchObject({ ok: true, value: { kind: 'ours', doc } });
}

export async function erase(stage: Stage, files: readonly string[]): Promise<void> {
  for (const file of files) {
    await stage.world.remove(file);
  }
}

/** `edited` with every call of the window numbered. */
export async function counted(autosave = false) {
  let meddler!: Meddler;
  const stage = await edited({
    autosave,
    wrap: (tap, world) => {
      meddler = new Meddler(tap, world.dir);

      return meddler;
    },
  });

  return { stage, meddler };
}
