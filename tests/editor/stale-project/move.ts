// SSD-798, stage B (tester): what the scenarios of the move share: the places of X on the disk, the pair read from both
// files wherever they lie, the statuses a save went through and the ways out of the screen.
import { expect, vi } from 'vitest';
import { createCloseGuard } from '../../../src/app/close-guard';
import type { StorageAdapter } from '../../../src/common/types/storage/adapter';
import { contractsFileOf } from '../../../src/storage/projects';
import type { World } from '../../storage/stale-project/support';
import { OF_Y, X, Z, contractsOf, namesake, part, text } from '../../storage/stale-project/support';
import { XC, until } from './stage';
import type { Stage } from './stage';

export const FORWARD = { from: 'n_1', side: { from: 'A' } };
/** What a reversal makes of the pair: the arrow turns, and the responsible end changes its side with it. */
export const REVERSED = { from: 'n_2', side: { to: 'A' } };
export const MANIFEST = 'project.json';
export const OF_Z = ['schemas/z.json', 'schemas/z.contracts.json'] as const;

export type Place = 'gone' | 'twin';
export const NEW_FILE: Record<Place, string> = { gone: X.file, twin: 'schemas/x-2.json' };

/** Another program takes the files of X out, all or those named, and its entry. */
export async function takeOut(s: Stage, files: readonly string[] = [X.file, XC]): Promise<void> {
  await s.dropEntry();

  for (const file of files) {
    if (await s.w.has(file)) {
      await s.w.remove(file);
    }
  }
}

/** `gone`: the entry and both files; `twin`: and another window made Y of the same name in their place. */
export async function lose(s: Stage, place: Place): Promise<void> {
  if (place === 'gone') {
    await takeOut(s);
  } else {
    await namesake(s.w);
  }
}

export async function pairAt(s: Stage, file: string) {
  const contracts = contractsFileOf(file);

  if (!(await s.w.has(file)) || !(await s.w.has(contracts))) {
    return null;
  }

  const schema = JSON.parse(await s.w.get(file)) as { edges: { from: { node: string } }[] };
  const doc = JSON.parse(await s.w.get(contracts)) as {
    edges: { e_1?: { responsibility: object }[] };
  };

  return { from: schema.edges[0]!.from.node, side: doc.edges.e_1?.[0]?.responsibility };
}

/** Every status from now on; the last one is the present. */
export function statuses(s: Stage): string[] {
  const seen: string[] = [];
  const { persistence } = s.open();

  persistence.subscribe(() => void seen.push(persistence.status));

  return seen;
}

export const writesOf = (s: Stage, file: string, from = 0) =>
  s.calls(from).filter((c) => c === `writeText ${file}`).length;
export const allWrites = (s: Stage, from = 0) =>
  s.calls(from).filter((c) => /^(write|remove)/.test(c));
/** The files that are not of X are as they were. */
export const others = async (s: Stage, place: Place) =>
  part(await s.w.snap(), place === 'twin' ? [...OF_Y, ...OF_Z] : OF_Z);
export const docOf = (s: Stage) => {
  const phase = s.editor().contracts;

  return phase.kind === 'ready' ? phase.doc : null;
};

/** The project opened anew by another session: X opens, its contracts are read. */
export async function reopened(s: Stage) {
  const { st, project } = await s.w.open();
  const { loadContracts, loadSchema } = await import('../../../src/storage/projects');
  const schema = await loadSchema(st, project, X.id);
  const contracts = await loadContracts(st, project, X.id);

  return { project, schema, contracts };
}

export function guardOf(s: Stage, autosave = false) {
  const guard = createCloseGuard({
    getWork: () => s.session.unsavedWork,
    getAutosave: () => autosave,
  });
  const close = () => {
    const preventDefault = vi.fn();
    const done = guard.onCloseRequest({ preventDefault } as never);

    return { done, stopped: () => preventDefault.mock.calls.length > 0 };
  };

  return { guard, close };
}

/** The way out with "Don't save"; the question must offer it. */
export const discardBy = {
  async leave(s: Stage): Promise<void> {
    expect((await s.leave()).linkedHalfSaved ?? false).toBe(false);
    s.session.answerLeave('discard');
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
  },
  async close(s: Stage): Promise<void> {
    const { guard, close } = guardOf(s);
    const closing = close();

    await until(() => expect(guard.getState().open).toBe(true));
    expect(guard.getState().linkedHalfSaved ?? false).toBe(false);
    guard.answer('discard');
    await closing.done;
    expect(closing.stopped()).toBe(false);
  },
  async select(s: Stage): Promise<void> {
    s.session.select(Z.id);
    await until(() => expect(s.question()).not.toBeNull());
    expect(s.question()!.linkedHalfSaved ?? false).toBe(false);
    s.session.answerLeave('discard');
    await until(() => expect(s.open().schemaId).toBe(Z.id));
  },
};
/** Leaves for the projects without a question. */
export async function leaveQuietly(s: Stage): Promise<void> {
  s.session.leave();
  await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
  expect(s.question()).toBeNull();
}

export async function cancelQuestion(s: Stage): Promise<void> {
  s.session.answerLeave('cancel');
  await until(() => expect(s.question()).toBeNull());
}

/** Parks the next write of the file until `go`; `reached` settles when it has come to it. */
export function park(s: Stage, file: string, nth = 1, op: 'writeText' | 'readText' = 'writeText') {
  let reach = () => {};
  let go = () => {};
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const gate = new Promise<void>((resolve) => (go = resolve));

  s.st.before(op, file, nth, async () => {
    reach();
    await gate;
  });

  return { reached, go: () => go() };
}

/** The write is parked while the action still runs; an action that ends without it is a failure, not a wait. */
export async function parkedIn(gate: { reached: Promise<void> }, action: Promise<unknown>) {
  const first = await Promise.race([
    gate.reached.then(() => 'parked'),
    action.then(() => 'the action ended without the write'),
  ]);

  expect(first).toBe('parked');
}

interface Contents {
  id: string;
  schemaId: string;
  edges: { from: { node: string } }[] & {
    e_1: { id: string; title?: string; responsibility: object }[];
  };
  layout: { nodes: { n_1: { x: number } } };
}
/** The JSON of a file of the project; that it is there is asked first. */
export async function jsonAt(s: Stage, file: string): Promise<Contents> {
  expect(await s.w.has(file), `${file} is there`).toBe(true);

  return JSON.parse(await s.w.get(file)) as Contents;
}

export const mine = (title: string, extra: object = {}) =>
  text({
    ...contractsOf(X.id),
    edges: {
      e_1: [
        { ...(contractsOf(X.id).edges.e_1![0] as object), title, responsibility: { from: 'A' } },
      ],
    },
    ...extra,
  });

/** Notes in `bare` every write of project.json that brings X there while the file it names is not on the disk. */
export function watched(st: StorageAdapter, w: World, bare: string[]): StorageAdapter {
  const has = (list: { id: string; file: string }[]) => list.find((e) => e.id === X.id);

  return new Proxy(st, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;

      if (key === 'writeText') {
        return async (path: string, content: string) => {
          await target.writeText(path, content);

          if (!path.endsWith(MANIFEST)) {
            return;
          }

          const now = has(
            (JSON.parse(content) as { schemas: { id: string; file: string }[] }).schemas,
          );

          if (now !== undefined && !(await w.has(now.file))) {
            bare.push(now.file);
          }
        };
      }

      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
}
