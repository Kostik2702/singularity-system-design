// SSD-931 (tester): what the scenarios of an undone edit share. Another program takes the record of X out, the person
// edits a contract, an action that does not save X brings the record back, and the edit is undone.
import { expect, vi } from 'vitest';
import {
  SCHEMA_D,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { MANIFEST, mine, takeOut } from './move';
import { CONTRACTS_PATH_X, edited } from './stage';
import type { Stage } from './stage';

export { SCHEMA_D, MANIFEST, SCHEMA_X, CONTRACTS_PATH_X, SCHEMA_Z, mine, takeOut };
export type { Stage };

export type Options = NonNullable<Parameters<typeof edited>[0]>;
/** X, Z and D; the contracts of X are loaded, read "loaded" and were saved by this window. */
export function three(options: Options = {}): Promise<Stage> {
  options.seeds ??= [SCHEMA_X, SCHEMA_Z, SCHEMA_D];

  return edited(options);
}

export function undo(stage: Stage) {
  stage.editor().undo();
}

export function redo(stage: Stage) {
  stage.editor().redo();
}

export const ACTIONS: Record<string, (stage: Stage) => Promise<unknown>> = {
  'renames X': (stage) => stage.session.rename(SCHEMA_X.id, 'New'),
  'renames Z': (stage) => stage.session.rename(SCHEMA_Z.id, 'New'),
  'deletes D': (stage) => stage.session.remove(SCHEMA_D.id),
};
/** The record and the contracts are gone, a contract is edited, X is renamed: the record is back. */
export async function returned(options: Options = {}): Promise<Stage> {
  const stage = await three(options);

  await takeOut(stage, [CONTRACTS_PATH_X]);
  stage.retitle('t1');
  expect(await stage.session.rename(SCHEMA_X.id, 'New')).toEqual({ ok: true });
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);

  return stage;
}

/** And the edit is undone: the window says that something is unsaved, the disk has no contracts of X. */
export async function undone(options: Options = {}): Promise<Stage> {
  const stage = await returned(options);

  undo(stage);
  await waits(stage);

  return stage;
}

export function titleInWindow(stage: Stage) {
  const phase = stage.editor().contracts;

  return phase.kind === 'ready' ? (phase.doc.edges.e_1?.[0] as { title?: string }).title : null;
}

export async function waits(stage: Stage): Promise<void> {
  expect(stage.open().schemaId).toBe(SCHEMA_X.id);
  expect(titleInWindow(stage)).toBe('loaded');
  expect(stage.status()).toBe('dirty');
  expect(stage.open().persistence.hasUnsavedChanges()).toBe(true);
  expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
}

/** "Saved", the contracts of the window lie beside X, and the next save asks nothing of the disk. */
export async function lies(stage: Stage, title = 'loaded', copies: readonly string[] = []) {
  expect(stage.status()).toBe('saved');
  expect(await stage.titleOnDisk()).toBe(title);
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
  expect(await copied(stage)).toEqual(copies);
  const from = stage.storage.log.length;

  await stage.save();
  expect(stage.calls(from)).toEqual([]);
}

/** What the copies hold. */
export async function copied(stage: Stage) {
  return Promise.all((await stage.copies()).map((name) => stage.world.get(`schemas/${name}`)));
}

/** The kinds of the notices shown from now on, with the path they name. */
export function told(stage: Stage): string[] {
  const all: string[] = [];
  let last: unknown = stage.session.getSnapshot().notice;

  stage.session.subscribe(() => {
    const { notice } = stage.session.getSnapshot();

    if (notice !== null && notice !== last) {
      all.push(`${notice.kind} ${'path' in notice ? String(notice.path) : ''}`.trim());
    }

    last = notice;
  });

  return all;
}

export function ofContracts(stage: Stage, from = 0) {
  return stage.calls(from).filter((call) => call.endsWith(CONTRACTS_PATH_X));
}

export function sleep(ms: number) {
  return vi.advanceTimersByTimeAsync(ms);
}

/** What another program leaves at the path of the contracts of X; `own` is what the window has there. */
export const LIES: Record<string, (own: string) => string | null> = {
  nothing: () => null,
  'the same': (own) => own,
  'other contracts of X': () => mine('theirs'),
  'contracts of a schema that is gone': () => toJsonText(contractsOf('sch_gone')),
  'contracts of Z': () => toJsonText(contractsOf(SCHEMA_Z.id, '/theirs')),
  'a newer version': () => mine('theirs', { formatVersion: 99 }),
  'an unreadable text': () => '<<<<<<< HEAD\n{"form',
  'an empty file': () => '',
  'contracts of X without one contract': () =>
    toJsonText({ ...contractsOf(SCHEMA_X.id), edges: {} }),
};
export async function lay(stage: Stage, content: string | null): Promise<void> {
  if (content !== null) {
    await stage.world.put(CONTRACTS_PATH_X, content);
  } else if (await stage.world.has(CONTRACTS_PATH_X)) {
    await stage.world.remove(CONTRACTS_PATH_X);
  }
}
