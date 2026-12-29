// SSD-931 (tester): what the scenarios of an undone edit share. Another program takes the record of X out, the person
// edits a contract, an action that does not save X brings the record back, and the edit is undone.
import { expect, vi } from 'vitest';
import { D, X, Z, contractsOf, text } from '@tests/storage/stale-project/support';
import { MANIFEST, mine, takeOut } from './move';
import { XC, edited } from './stage';
import type { Stage } from './stage';

export { D, MANIFEST, X, XC, Z, mine, takeOut };
export type { Stage };

export type Options = NonNullable<Parameters<typeof edited>[0]>;
/** X, Z and D; the contracts of X are loaded, read "loaded" and were saved by this window. */
export const three = (options: Options = {}): Promise<Stage> => {
  options.seeds ??= [X, Z, D];

  return edited(options);
};

export const undo = (s: Stage) => s.editor().undo();
export const redo = (s: Stage) => s.editor().redo();

export const ACTIONS: Record<string, (s: Stage) => Promise<unknown>> = {
  'renames X': (s) => s.session.rename(X.id, 'New'),
  'renames Z': (s) => s.session.rename(Z.id, 'New'),
  'deletes D': (s) => s.session.remove(D.id),
};
/** The record and the contracts are gone, a contract is edited, X is renamed: the record is back. */
export async function returned(options: Options = {}): Promise<Stage> {
  const s = await three(options);

  await takeOut(s, [XC]);
  s.retitle('t1');
  expect(await s.session.rename(X.id, 'New')).toEqual({ ok: true });
  expect(await s.w.fileOf(X.id)).toBe(X.file);

  return s;
}

/** And the edit is undone: the window says that something is unsaved, the disk has no contracts of X. */
export async function undone(options: Options = {}): Promise<Stage> {
  const s = await returned(options);

  undo(s);
  await waits(s);

  return s;
}

export const titleInWindow = (s: Stage) => {
  const phase = s.editor().contracts;

  return phase.kind === 'ready' ? (phase.doc.edges.e_1?.[0] as { title?: string }).title : null;
};

export async function waits(s: Stage): Promise<void> {
  expect(s.open().schemaId).toBe(X.id);
  expect(titleInWindow(s)).toBe('loaded');
  expect(s.status()).toBe('dirty');
  expect(s.open().persistence.hasUnsavedChanges()).toBe(true);
  expect(await s.w.has(XC)).toBe(false);
}

/** "Saved", the contracts of the window lie beside X, and the next save asks nothing of the disk. */
export async function lies(s: Stage, title = 'loaded', copies: readonly string[] = []) {
  expect(s.status()).toBe('saved');
  expect(await s.titleOnDisk()).toBe(title);
  expect(await s.w.fileOf(X.id)).toBe(X.file);
  expect(await copied(s)).toEqual(copies);
  const from = s.st.log.length;

  await s.save();
  expect(s.calls(from)).toEqual([]);
}

/** What the copies hold. */
export const copied = async (s: Stage) =>
  Promise.all((await s.copies()).map((name) => s.w.get(`schemas/${name}`)));
/** The kinds of the notices shown from now on, with the path they name. */
export function told(s: Stage): string[] {
  const all: string[] = [];
  let last: unknown = s.session.getSnapshot().notice;

  s.session.subscribe(() => {
    const { notice } = s.session.getSnapshot();

    if (notice !== null && notice !== last) {
      all.push(`${notice.kind} ${'path' in notice ? String(notice.path) : ''}`.trim());
    }

    last = notice;
  });

  return all;
}

export const ofContracts = (s: Stage, from = 0) => s.calls(from).filter((c) => c.endsWith(XC));
export const sleep = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** What another program leaves at the path of the contracts of X; `own` is what the window has there. */
export const LIES: Record<string, (own: string) => string | null> = {
  nothing: () => null,
  'the same': (own) => own,
  'other contracts of X': () => mine('theirs'),
  'contracts of a schema that is gone': () => text(contractsOf('sch_gone')),
  'contracts of Z': () => text(contractsOf(Z.id, '/theirs')),
  'a newer version': () => mine('theirs', { formatVersion: 99 }),
  'an unreadable text': () => '<<<<<<< HEAD\n{"form',
  'an empty file': () => '',
  'contracts of X without one contract': () => text({ ...contractsOf(X.id), edges: {} }),
};
export async function lay(s: Stage, content: string | null): Promise<void> {
  if (content !== null) {
    await s.w.put(XC, content);
  } else if (await s.w.has(XC)) {
    await s.w.remove(XC);
  }
}
