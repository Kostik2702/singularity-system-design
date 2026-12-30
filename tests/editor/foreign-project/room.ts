// SSD-799 (tester): the screen of a project whose folder is swapped for that of another project, in memory or on a real
// disk. X is open, its edge has one contract, whose responsibility a reversal turns round.
import { expect, vi } from 'vitest';
import { createCloseGuard } from '@/app/close-guard';
import { createProjectSession } from '@/features/editor/screen/project-session';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { Seed } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, createScene } from '@tests/storage/foreign-project/support';
import type { Kind } from '@tests/storage/foreign-project/support';

export function until(check: () => void | Promise<void>) {
  return vi.waitFor(check, { timeout: 6000, interval: 10 });
}

export const FORWARD = { from: 'n_1', side: { from: 'A' } };
export const REVERSED = { from: 'n_2', side: { to: 'A' } };

export async function createRoom(kind: Kind = 'memory', options: { autosave?: boolean } = {}) {
  const autosave = options.autosave ?? false;
  const scene = await createScene(kind);
  const { world } = scene;

  for (const seed of [SCHEMA_X, SCHEMA_Z] as Seed[]) {
    const schema = schemaOf(seed.id, seed.name) as unknown as { edges: object[] };
    const edges = schema.edges.map((edge) => ({ ...edge, contractCount: 1 }));

    await world.put(seed.file, toJsonText({ ...schema, edges }));
    const doc = contractsOf(seed.id) as unknown as { edges: { e_1: object[] } };
    const e_1 = doc.edges.e_1.map((contract) => ({ ...contract, responsibility: { from: 'A' } }));

    await world.put(
      seed.file.replace('.json', '.contracts.json'),
      toJsonText({ ...doc, edges: { e_1 } }),
    );
  }

  const start = async () => {
    const { storage, project } = await world.open();
    const onLeave = vi.fn();
    const session = createProjectSession({
      storage,
      initial: project,
      isAutosaveOn: () => autosave,
      onLeave,
    });

    session.start();
    await until(() => expect(session.getSnapshot().session).not.toBeNull());
    const open = () => session.getSnapshot().session!;
    const codeOf = (error: unknown) =>
      (error as { projectError?: { code: string } } | null)?.projectError?.code ?? null;
    const guard = createCloseGuard({
      getWork: () => session.unsavedWork,
      isAutosaveOn: () => autosave,
    });
    const dispatch = (command: unknown) =>
      expect(
        open()
          .store.getState()
          .dispatch(command as never),
      ).toMatchObject({ ok: true });

    return {
      storage,
      session,
      onLeave,
      open,
      guard,
      codeOf,
      editor: () => open().store.getState(),
      status: () => open().persistence.status,
      failure: () => codeOf(open().persistence.lastError),
      save: () => open().persistence.save(),
      question: () => session.getSnapshot().leaveQuestion,
      list: () =>
        session
          .getSnapshot()
          .project.manifest.schemas.map(({ id, name, file }) => [id, name, file]),
      move: (x: number) => dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x, y: 7 }] }),
      retitle: (value: string) =>
        dispatch({
          type: 'setContractValue',
          edgeId: 'e_1',
          contractId: 'c_1',
          path: ['title'],
          value,
        }),
      reverse: () => dispatch({ type: 'reverseEdge', id: 'e_1' }),
      async asked() {
        await until(() => expect(session.getSnapshot().leaveQuestion).not.toBeNull());

        return session.getSnapshot().leaveQuestion!;
      },
      /** The window is asked to close; `stopped` says that it stays. */
      close() {
        const preventDefault = vi.fn();
        const done = guard.onCloseRequest({ preventDefault } as never);

        return { done, stopped: () => preventDefault.mock.calls.length > 0 };
      },
      async closing() {
        await until(() => expect(guard.getState()).toMatchObject({ open: true, isBusy: false }));

        return guard.getState();
      },
    };
  };

  const json = async (relativePath: string) => JSON.parse(await world.get(relativePath)) as never;

  return {
    ...scene,
    start,
    async nodeOnDisk() {
      const doc: { layout: { nodes: { n_1: { x: number } } } } = await json(SCHEMA_X.file);

      return doc.layout.nodes.n_1.x;
    },
    async titleOnDisk() {
      const doc: { edges: { e_1: { title?: string }[] } } = await json(CONTRACTS_PATH_X);

      return doc.edges.e_1[0]!.title;
    },
    /** Both files of X: which way the edge goes and which end the contract names. */
    async pair() {
      const schema: { edges: { from: { node: string } }[] } = await json(SCHEMA_X.file);
      const doc: { edges: { e_1: { responsibility: object }[] } } = await json(CONTRACTS_PATH_X);

      return { from: schema.edges[0]!.from.node, side: doc.edges.e_1[0]!.responsibility };
    },
  };
}

export type Room = Awaited<ReturnType<typeof createRoom>>;
