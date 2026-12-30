// SSD-944 (tester): what the scenarios of a loss that a write finds share. X, Z and D are in the project, X is open, its
// contracts read «loaded» and were saved by this window. Another program acts between two calls of the storage.
import { expect } from 'vitest';
import {
  SCHEMA_D,
  SCHEMA_X,
  SCHEMA_Z,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { MANIFEST, mine, pairAt, statuses, takeOut } from './move';
import { XC, edited } from './stage';
import type { Stage } from './stage';

export { SCHEMA_D, MANIFEST, SCHEMA_X, XC, SCHEMA_Z, mine };
export type { Stage };

/** `files`: both files of X are erased, its entry stays; `whole`: the entry goes too. */
export type Loss = 'files' | 'whole';
export const LOSSES: Loss[] = ['files', 'whole'];
export async function lose(stage: Stage, loss: Loss): Promise<void> {
  if (loss === 'whole') {
    return takeOut(stage);
  }

  for (const file of [SCHEMA_X.file, XC]) {
    if (await stage.w.has(file)) {
      await stage.w.remove(file);
    }
  }
}

export function createRoom(options: Parameters<typeof edited>[0] = {}): Promise<Stage> {
  return edited({ seeds: [SCHEMA_X, SCHEMA_Z, SCHEMA_D], ...options });
}

export function undo(stage: Stage) {
  stage.editor().undo();
}

export function redo(stage: Stage) {
  stage.editor().redo();
}

/** Right before the `nth` look at project.json from now on; `fired` says that it came to it. */
export function atLook(stage: Stage, act: () => unknown, nth = 1): { fired: () => boolean } {
  let fired = false;

  stage.st.before('readText', MANIFEST, nth, async () => {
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

export function refuseSheet(stage: Stage) {
  stage.st.break('writeText', SCHEMA_X.file);
}

/** X returned by another program: its node lies at 777, its contracts read «theirs» (none when null). */
export async function comesBack(stage: Stage, contracts: string | null = 'theirs'): Promise<void> {
  const sheet = schemaOf(SCHEMA_X.id, SCHEMA_X.name) as unknown as {
    edges: object[];
    layout: { nodes: { n_1: { x: number } } };
  };

  sheet.edges = sheet.edges.map((edge) => ({ ...edge, contractCount: 1 }));
  sheet.layout.nodes.n_1.x = 777;
  await stage.w.put(SCHEMA_X.file, toJsonText(sheet));

  if (contracts !== null) {
    await stage.w.put(XC, mine(contracts));
  }

  if ((await stage.w.fileOf(SCHEMA_X.id)) === undefined) {
    await stage.w.edit((all) => [
      ...all,
      { id: SCHEMA_X.id, file: SCHEMA_X.file, name: SCHEMA_X.name },
    ]);
  }
}

/** The return of X was refused by the disk: the edit «t1» stands, or was undone at the moment given. */
export type When =
  'the contracts are written' | 'the sheet is written' | 'after the refusal' | null;
export async function refused(stage: Stage, loss: Loss, when: When): Promise<void> {
  stage.retitle('t1');
  refuseSheet(stage);
  const hook = atLook(stage, async () => {
    await lose(stage, loss);

    if (when === 'the contracts are written') {
      undo(stage);
    }
  });

  if (when === 'the sheet is written') {
    stage.st.before('writeText', SCHEMA_X.file, 1, () => undo(stage));
  }

  await stage.save();
  expect(hook.fired()).toBe(true);

  if (when === 'after the refusal') {
    undo(stage);
  }

  expect(await stage.w.has(SCHEMA_X.file)).toBe(false);
  expect(await stage.w.has(XC)).toBe(false);
}

export function owes(stage: Stage) {
  const { persistence } = stage.open();

  expect(persistence.status).toBe('error');
  expect(persistence.hasUnsavedChanges()).toBe(true);
}

/** «Сохранено» is true: X is in the project with both files, and the next save asks nothing of the disk. */
export async function whole(
  stage: Stage,
  {
    title = 'loaded',
    x = 0,
    file = SCHEMA_X.file,
  }: { title?: string; x?: number; file?: string } = {},
): Promise<void> {
  expect(stage.status()).toBe('saved');
  expect(await stage.w.fileOf(SCHEMA_X.id)).toBe(file);
  const contracts = file.replace(/\.json$/, '.contracts.json');

  expect((await stage.nodeOnDisk(file)).x).toBe(x);
  expect(await stage.titleOnDisk(contracts)).toBe(title);
  expect(await pairAt(stage, file)).toEqual({ from: 'n_1', side: { from: 'A' } });
  const from = stage.st.log.length;

  await stage.save();
  expect(stage.calls(from)).toEqual([]);
}

/** The statuses from now on, each «saved» with the calls that came before it. */
export function savedAfter(stage: Stage): { seen: string[]; at: number[] } {
  const seen = statuses(stage);
  const at: number[] = [];
  const { persistence } = stage.open();

  persistence.subscribe(() => {
    if (persistence.status === 'saved') {
      at.push(stage.st.log.length);
    }
  });

  return { seen, at };
}
