// SSD-944 (tester): what the scenarios of a loss that a write finds share. X, Z and D are in the project, X is open, its
// contracts read «loaded» and were saved by this window. Another program acts between two calls of the storage.
import { expect } from 'vitest';
import { D, X, Z, schemaOf, text } from '@tests/storage/stale-project/support';
import { MANIFEST, mine, pairAt, statuses, takeOut } from './move';
import { XC, edited } from './stage';
import type { Stage } from './stage';

export { D, MANIFEST, X, XC, Z, mine };
export type { Stage };

/** `files`: both files of X are erased, its entry stays; `whole`: the entry goes too. */
export type Loss = 'files' | 'whole';
export const LOSSES: Loss[] = ['files', 'whole'];
export async function lose(s: Stage, loss: Loss): Promise<void> {
  if (loss === 'whole') {
    return takeOut(s);
  }

  for (const file of [X.file, XC]) {
    if (await s.w.has(file)) {
      await s.w.remove(file);
    }
  }
}

export const room = (options: Parameters<typeof edited>[0] = {}): Promise<Stage> =>
  edited({ seeds: [X, Z, D], ...options });
export const undo = (s: Stage) => s.editor().undo();
export const redo = (s: Stage) => s.editor().redo();

/** Right before the `nth` look at project.json from now on; `fired` says that it came to it. */
export function atLook(s: Stage, act: () => unknown, nth = 1): { fired: () => boolean } {
  let fired = false;

  s.st.before('readText', MANIFEST, nth, async () => {
    fired = true;
    await act();
  });

  return { fired: () => fired };
}

/**
 * After the `nth` reading of the file, whoever goes on to read or to write next: the same instant for any code. After the
 * first one: right before the second, when project.json was looked at.
 */
export function afterRead(
  st: Stage['st'],
  file: string,
  nth: number,
  act: () => Promise<unknown> | unknown,
): { fired: () => boolean } {
  let left = nth;

  if (nth === 1) {
    st.before('readBytes', file, 2, async () => {
      left = 0;
      await act();
    });

    return { fired: () => left <= 0 };
  }

  const read = st.readBytes.bind(st);

  st.readBytes = async (path) => {
    const bytes = await read(path);

    if (path.endsWith(file) && (left -= 1) === 0) {
      await act();
    }

    return bytes;
  };

  return { fired: () => left <= 0 };
}

export const refuseSheet = (s: Stage) => s.st.break('writeText', X.file);

/** X returned by another program: its node lies at 777, its contracts read «theirs» (none when null). */
export async function comesBack(s: Stage, contracts: string | null = 'theirs'): Promise<void> {
  const sheet = schemaOf(X.id, X.name) as unknown as {
    edges: object[];
    layout: { nodes: { n_1: { x: number } } };
  };

  sheet.edges = sheet.edges.map((e) => ({ ...e, contractCount: 1 }));
  sheet.layout.nodes.n_1.x = 777;
  await s.w.put(X.file, text(sheet));

  if (contracts !== null) {
    await s.w.put(XC, mine(contracts));
  }

  if ((await s.w.fileOf(X.id)) === undefined) {
    await s.w.edit((all) => [...all, { id: X.id, file: X.file, name: X.name }]);
  }
}

/** The return of X was refused by the disk: the edit «t1» stands, or was undone at the moment given. */
export type When =
  'the contracts are written' | 'the sheet is written' | 'after the refusal' | null;
export async function refused(s: Stage, loss: Loss, when: When): Promise<void> {
  s.retitle('t1');
  refuseSheet(s);
  const hook = atLook(s, async () => {
    await lose(s, loss);

    if (when === 'the contracts are written') {
      undo(s);
    }
  });

  if (when === 'the sheet is written') {
    s.st.before('writeText', X.file, 1, () => undo(s));
  }

  await s.save();
  expect(hook.fired()).toBe(true);

  if (when === 'after the refusal') {
    undo(s);
  }

  expect(await s.w.has(X.file)).toBe(false);
  expect(await s.w.has(XC)).toBe(false);
}

export const owes = (s: Stage) => {
  const { persistence } = s.open();

  expect(persistence.status).toBe('error');
  expect(persistence.hasUnsavedChanges()).toBe(true);
};

/** «Сохранено» is true: X is in the project with both files, and the next save asks nothing of the disk. */
export async function whole(
  s: Stage,
  { title = 'loaded', x = 0, file = X.file }: { title?: string; x?: number; file?: string } = {},
): Promise<void> {
  expect(s.status()).toBe('saved');
  expect(await s.w.fileOf(X.id)).toBe(file);
  const contracts = file.replace(/\.json$/, '.contracts.json');

  expect((await s.nodeOnDisk(file)).x).toBe(x);
  expect(await s.titleOnDisk(contracts)).toBe(title);
  expect(await pairAt(s, file)).toEqual({ from: 'n_1', side: { from: 'A' } });
  const from = s.st.log.length;

  await s.save();
  expect(s.calls(from)).toEqual([]);
}

/** The statuses from now on, each «saved» with the calls that came before it. */
export function savedAfter(s: Stage): { seen: string[]; at: number[] } {
  const seen = statuses(s);
  const at: number[] = [];
  const { persistence } = s.open();

  persistence.subscribe(() => {
    if (persistence.status === 'saved') {
      at.push(s.st.log.length);
    }
  });

  return { seen, at };
}
