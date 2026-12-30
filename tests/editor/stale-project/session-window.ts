// @vitest-environment node
// The screen of a project (window 1) while another window deletes, renames or moves schemas, also in the middle of a
// save and of "Start over". The files are read past the application.
import { expect, vi } from 'vitest';
import { createCloseGuard } from '@/app/close-guard';
import { contractsFileOf } from '@/storage/projects';
import { createProjectSession } from '@/features/editor/screen/project-session';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  memoryWorld,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';
import { waitUntil } from './stage';

export function settle() {
  return new Promise<void>((resolve) => setTimeout(resolve, 20));
}

/** Window 1 as a session of the screen, its first schema open. */
export async function openScreen(options: { autosave: boolean; seeds?: Seed[] }) {
  const world = await memoryWorld(options.seeds ?? [SCHEMA_X, SCHEMA_Z]);

  // The index of the schemas promises the contract that is in the file
  for (const seed of options.seeds ?? [SCHEMA_X, SCHEMA_Z]) {
    const schema = schemaOf(seed.id, seed.name) as unknown as { edges: object[] };

    schema.edges = schema.edges.map((edge) => ({ ...edge, contractCount: 1 }));
    await world.put(seed.file, toJsonText(schema));
    // A reversal turns the responsibility round, so both files change
    const contracts = contractsOf(seed.id) as unknown as { edges: Record<string, object[]> };

    contracts.edges.e_1 = contracts.edges.e_1!.map((contract) => ({
      ...contract,
      responsibility: { from: 'A' },
    }));
    await world.put(contractsFileOf(seed.file), toJsonText(contracts));
  }

  const { storage, project } = await world.open();
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => options.autosave,
    onLeave,
  });

  session.start();
  await waitUntil(() => expect(session.getSnapshot().session).not.toBeNull());
  const open = () => session.getSnapshot().session!;
  const guard = createCloseGuard({
    getWork: () => session.unsavedWork,
    isAutosaveOn: () => options.autosave,
  });

  return {
    world,
    storage,
    session,
    open,
    onLeave,
    guard,
    status: () => open().persistence.status,
    question: () => session.getSnapshot().leaveQuestion,
    dispatch: (command: unknown) =>
      open()
        .store.getState()
        .dispatch(command as never),
    /** An edit that is seen in the file: one more node. */
    mark: (name: string, id: string) =>
      expect(
        open()
          .store.getState()
          .dispatch({
            type: 'addNode',
            args: { id, type: 'service', name, position: { x: 900, y: 0 } },
          }),
      ).toMatchObject({ ok: true }),
    /** The window is asked to close; `stopped` says whether it stays. */
    close: () => {
      const preventDefault = vi.fn();
      const done = guard.onCloseRequest({ preventDefault } as never);

      return { done, stopped: () => preventDefault.mock.calls.length > 0 };
    },
  };
}

export type Screen = Awaited<ReturnType<typeof openScreen>>;

export async function nodesIn(world: World, file: string): Promise<string[]> {
  return (JSON.parse(await world.get(file)) as { nodes: { name: string }[] }).nodes.map(
    (node) => node.name,
  );
}

/** The contracts are open, the edge that has them is reversed. */
export async function reversed(screen: Screen, arrange: (screen: Screen) => Promise<unknown>) {
  await screen.open().contracts.enter();
  expect(screen.open().store.getState().contracts.kind).toBe('ready');
  await arrange(screen);
  expect(screen.dispatch({ type: 'reverseEdge', id: 'e_1' })).toMatchObject({ ok: true });
  expect(screen.open().persistence.hasSettledContracts()).toBe(false);

  return screen.world.snap();
}

export const out = {
  async leave(screen: Screen): Promise<void> {
    screen.session.leave();
    await waitUntil(() => expect(screen.question()).not.toBeNull());
    expect(screen.question()!.hasHalfSavedLink ?? false).toBe(false);
    screen.session.answerLeave('discard');
    await waitUntil(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
  },
  async close(screen: Screen): Promise<void> {
    const closing = screen.close();

    await waitUntil(() => expect(screen.guard.getState().open).toBe(true));
    expect(screen.guard.getState().hasHalfSavedLink ?? false).toBe(false);
    screen.guard.answer('discard');
    await closing.done;
    expect(closing.stopped()).toBe(false);
  },
};

/** Both files of X as they lie at `file`: the arrow is turned, and the contracts with it; the entry names the file. */
export async function expectReversedOnDisk(screen: Screen, file: string): Promise<void> {
  expect((await screen.world.entries()).find((entry) => entry.id === SCHEMA_X.id)).toMatchObject({
    file,
    name: 'x',
  });
  const schema = JSON.parse(await screen.world.get(file));

  expect(schema.id).toBe(SCHEMA_X.id);
  expect(schema.edges[0]).toMatchObject({ from: { node: 'n_2' }, to: { node: 'n_1' } });
  const doc = JSON.parse(await screen.world.get(contractsFileOf(file)));

  expect(doc.schemaId).toBe(SCHEMA_X.id);
  expect(doc.edges.e_1[0].responsibility).toEqual({ to: 'A' });
}

/** The ways out when nothing is unsaved: no question. */
export const quietly = {
  async leave(screen: Screen): Promise<void> {
    screen.session.leave();
    await waitUntil(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
    expect(screen.question()).toBeNull();
  },
  async close(screen: Screen): Promise<void> {
    const closing = screen.close();

    await closing.done;
    expect(screen.guard.getState().open).toBe(false);
    expect(closing.stopped()).toBe(false);
  },
};

export const CONTRACTS_PATH_A = 'schemas/a.contracts.json';

export function retitle(screen: Screen, value: string) {
  expect(
    screen.dispatch({
      type: 'setContractValue',
      edgeId: 'e_1',
      contractId: 'c_1',
      path: ['title'],
      value,
    }),
  ).toMatchObject({ ok: true });
}

export const CONTRACTS_PATH_X = 'schemas/x.contracts.json';

export const SIDES = ['before', 'after'] as const;

type Side = (typeof SIDES)[number];

interface Moment {
  side: Side;
  file: string;
}

/** Right before the write of `file`, or between it and the second read of project.json. */
export function inTheMiddle(
  screen: Screen,
  { side, file }: Moment,
  act: () => Promise<unknown>,
): void {
  if (side === 'before') {
    screen.storage.before({ op: 'writeText', ends: file, nth: 1 }, async () => {
      await act();
    });
  } else {
    screen.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await act();
    });
  }
}
