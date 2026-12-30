// What the scenarios of the move share: the places of X on the disk, the pair read from both files wherever they lie,
// the statuses a save went through and the ways out of the screen.
import { expect, vi } from 'vitest';
import { createCloseGuard } from '@/app/close-guard';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { contractsFileOf } from '@/storage/projects';
import type { World } from '@tests/storage/stale-project/support';
import {
  OF_Y,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  namesake,
  part,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, waitUntil } from './stage';
import type { Stage } from './stage';

export const FORWARD = { from: 'n_1', side: { from: 'A' } };
/** What a reversal makes of the pair: the arrow turns, and the responsible end changes its side with it. */
export const REVERSED = { from: 'n_2', side: { to: 'A' } };
export const MANIFEST = 'project.json';
export const OF_SCHEMA_Z = ['schemas/z.json', 'schemas/z.contracts.json'] as const;

export type Place = 'gone' | 'twin';
export const NEW_FILE: Record<Place, string> = { gone: SCHEMA_X.file, twin: 'schemas/x-2.json' };

/** Another program takes the files of X out, all or those named, and its entry. */
export async function takeOut(
  stage: Stage,
  files: readonly string[] = [SCHEMA_X.file, CONTRACTS_PATH_X],
): Promise<void> {
  await stage.dropEntry();

  for (const file of files) {
    const isThere = await stage.world.has(file);

    if (isThere) {
      await stage.world.remove(file);
    }
  }
}

/** `gone`: the entry and both files; `twin`: and another window made Y of the same name in their place. */
export async function lose(stage: Stage, place: Place): Promise<void> {
  if (place === 'gone') {
    await takeOut(stage);
  } else {
    await namesake(stage.world);
  }
}

export async function pairAt(stage: Stage, file: string) {
  const contracts = contractsFileOf(file);

  const isSheetThere = await stage.world.has(file);

  if (!isSheetThere) {
    return null;
  }

  const isContractsThere = await stage.world.has(contracts);

  if (!isContractsThere) {
    return null;
  }

  const schema = JSON.parse(await stage.world.get(file)) as { edges: { from: { node: string } }[] };
  const doc = JSON.parse(await stage.world.get(contracts)) as {
    edges: { e_1?: { responsibility: object }[] };
  };

  return { from: schema.edges[0]!.from.node, side: doc.edges.e_1?.[0]?.responsibility };
}

/** Every status from now on; the last one is the present. */
export function statuses(stage: Stage): string[] {
  const seen: string[] = [];
  const { persistence } = stage.open();

  persistence.subscribe(() => {
    seen.push(persistence.status);
  });

  return seen;
}

export function writesOf(stage: Stage, file: string, from = 0) {
  return stage.calls(from).filter((call) => call === `writeText ${file}`).length;
}

export function allWrites(stage: Stage, from = 0) {
  return stage.calls(from).filter((call) => /^(write|remove)/.test(call));
}

/** The files that are not of X are as they were. */
export async function others(stage: Stage, place: Place) {
  return part(await stage.world.snap(), place === 'twin' ? [...OF_Y, ...OF_SCHEMA_Z] : OF_SCHEMA_Z);
}

export function docOf(stage: Stage) {
  const phase = stage.editor().contracts;

  return phase.kind === 'ready' ? phase.doc : null;
}

/** The project opened anew by another session: X opens, its contracts are read. */
export async function reopened(stage: Stage) {
  const { storage, project } = await stage.world.open();
  const { loadContracts, loadSchema } = await import('@/storage/projects');
  const schema = await loadSchema(storage, project, SCHEMA_X.id);
  const contracts = await loadContracts({ adapter: storage, project }, SCHEMA_X.id);

  return { project, schema, contracts };
}

export function guardOf(stage: Stage, { isAutosaveOn = false }: { isAutosaveOn?: boolean } = {}) {
  const guard = createCloseGuard({
    getWork: () => stage.session.unsavedWork,
    isAutosaveOn: () => isAutosaveOn,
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
  async leave(stage: Stage): Promise<void> {
    expect((await stage.leave()).hasHalfSavedLink ?? false).toBe(false);
    stage.session.answerLeave('discard');
    await waitUntil(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
  },
  async close(stage: Stage): Promise<void> {
    const { guard, close } = guardOf(stage);
    const closing = close();

    await waitUntil(() => expect(guard.getState().open).toBe(true));
    expect(guard.getState().hasHalfSavedLink ?? false).toBe(false);
    guard.answer('discard');
    await closing.done;
    expect(closing.stopped()).toBe(false);
  },
  async select(stage: Stage): Promise<void> {
    stage.session.select(SCHEMA_Z.id);
    await waitUntil(() => expect(stage.question()).not.toBeNull());
    expect(stage.question()!.hasHalfSavedLink ?? false).toBe(false);
    stage.session.answerLeave('discard');
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_Z.id));
  },
};

/** Leaves for the projects without a question. */
export async function leaveQuietly(stage: Stage): Promise<void> {
  stage.session.leave();
  await waitUntil(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
  expect(stage.question()).toBeNull();
}

export async function cancelQuestion(stage: Stage): Promise<void> {
  stage.session.answerLeave('cancel');
  await waitUntil(() => expect(stage.question()).toBeNull());
}

/** Parks the next write of the file until `go`; `reached` settles when it has come to it. */
export function park(
  stage: Stage,
  file: string,
  { nth = 1, op = 'writeText' }: { nth?: number; op?: 'writeText' | 'readText' } = {},
) {
  let reach = () => {};
  let go = () => {};
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    go = resolve;
  });

  stage.storage.before({ op, ends: file, nth }, async () => {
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
export async function jsonAt(stage: Stage, file: string): Promise<Contents> {
  expect(await stage.world.has(file), `${file} is there`).toBe(true);

  return JSON.parse(await stage.world.get(file)) as Contents;
}

export function mine(title: string, extra: object = {}) {
  return toJsonText({
    ...contractsOf(SCHEMA_X.id),
    edges: {
      e_1: [
        {
          ...(contractsOf(SCHEMA_X.id).edges.e_1![0] as object),
          title,
          responsibility: { from: 'A' },
        },
      ],
    },
    ...extra,
  });
}

/** Notes in `bare` every write of project.json that brings X there while the file it names is not on the disk. */
export function watched(storage: StorageAdapter, world: World, bare: string[]): StorageAdapter {
  const has = (list: { id: string; file: string }[]) =>
    list.find((entry) => entry.id === SCHEMA_X.id);

  return new Proxy(storage, {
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

          if (now === undefined) {
            return;
          }

          const isThere = await world.has(now.file);

          if (!isThere) {
            bare.push(now.file);
          }
        };
      }

      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
}
