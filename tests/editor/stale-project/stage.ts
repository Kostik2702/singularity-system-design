// SSD-798, stage A (tester): the screen of a project over a folder that another program changes. The schema X is open,
// its contracts are loaded, and its edge `e_1` has one contract whose responsibility a reversal turns round.
import { expect, vi } from 'vitest';
import type { StorageAdapter } from '../../../src/common/types/storage/adapter';
import { contractsFileOf } from '../../../src/storage/projects';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import {
  X,
  Z,
  contractsOf,
  memoryWorld,
  schemaOf,
  text,
} from '../../storage/stale-project/support';
import type { Seed, World } from '../../storage/stale-project/support';

export const XC = contractsFileOf(X.file);
export const until = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 5000, interval: 10 });

export async function stage(
  options: {
    autosave?: boolean;
    seeds?: Seed[];
    wrap?: (st: StorageAdapter, w: World) => StorageAdapter;
  } = {},
) {
  const seeds = options.seeds ?? [X, Z];
  const w = await memoryWorld(seeds);

  for (const seed of seeds) {
    const schema = schemaOf(seed.id, seed.name) as unknown as { edges: object[] };

    schema.edges = schema.edges.map((e) => ({ ...e, contractCount: 1 }));
    await w.put(seed.file, text(schema));
    const contracts = contractsOf(seed.id) as unknown as { edges: Record<string, object[]> };

    contracts.edges.e_1 = contracts.edges.e_1!.map((c) => ({
      ...c,
      responsibility: { from: 'A' },
    }));
    await w.put(contractsFileOf(seed.file), text(contracts));
  }

  const { st, project } = await w.open();
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage: options.wrap?.(st, w) ?? st,
    initial: project,
    getAutosave: () => options.autosave ?? false,
    onLeave,
  });

  session.start();
  await until(() => expect(session.getSnapshot().session).not.toBeNull());
  const open = () => session.getSnapshot().session!;
  const editor = () => open().store.getState();
  const dispatch = (command: unknown) =>
    expect(editor().dispatch(command as never)).toMatchObject({ ok: true });
  const json = async (file: string) => JSON.parse(await w.get(file)) as never;

  return {
    w,
    st,
    session,
    open,
    editor,
    onLeave,
    dispatch,
    status: () => open().persistence.status,
    error: () => {
      const { lastError } = open().persistence;

      return (lastError as { projectError?: { code: string; path?: string } } | null)?.projectError;
    },
    save: () => open().persistence.save(),
    question: () => session.getSnapshot().leaveQuestion,
    /** The person asks to leave for the projects; the question, once it is there. */
    async leave() {
      session.leave();
      await until(() => expect(session.getSnapshot().leaveQuestion).not.toBeNull());

      return session.getSnapshot().leaveQuestion!;
    },
    retitle: (value: string) =>
      dispatch({
        type: 'setContractValue',
        edgeId: 'e_1',
        contractId: 'c_1',
        path: ['title'],
        value,
      }),
    move: (x: number) => dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x, y: 7 }] }),
    reverse: () => dispatch({ type: 'reverseEdge', id: 'e_1' }),
    /** The title of the contract as it lies on the disk; null when it is not there. */
    async titleOnDisk(file = XC): Promise<string | null> {
      if (!(await w.has(file))) {
        return null;
      }

      const doc: { edges: { e_1?: { title?: string }[] } } = await json(file);

      return doc.edges.e_1?.[0]?.title ?? null;
    },
    async nodeOnDisk(file = X.file): Promise<{ x: number; y: number }> {
      return ((await json(file)) as { layout: { nodes: { n_1: { x: number; y: number } } } }).layout
        .nodes.n_1;
    },
    /** Both files of X: which way the edge goes, and which end the contract names. */
    async pair(): Promise<{ from: string; responsibility: string } | null> {
      if (!(await w.has(X.file)) || !(await w.has(XC))) {
        return null;
      }

      const schema: { edges: { from: { node: string } }[] } = await json(X.file);
      const doc: { edges: { e_1: { responsibility: { from: string } }[] } } = await json(XC);

      return {
        from: schema.edges[0]!.from.node,
        responsibility: doc.edges.e_1[0]!.responsibility.from,
      };
    },
    copies: async () => (await w.names()).filter((n) => n.endsWith('.bak.json')),
    dropEntry: () => w.edit((all) => all.filter((e) => e.id !== X.id)),
    calls: (from = 0) =>
      st.log.slice(from).map((c) => `${c.op} ${c.path.slice(w.dir.length + 1) || '.'}`),
    /** Right after the contracts of X were written in the pass number `pass` of the next write of them. */
    afterWrite: (act: () => Promise<unknown>, pass = 1) =>
      st.before('readText', 'project.json', pass * 2, async () => void (await act())),
  };
}

export type Stage = Awaited<ReturnType<typeof stage>>;

/** The stage with the contracts loaded, edited and saved once by this window. */
export async function edited(options: Parameters<typeof stage>[0] = {}): Promise<Stage> {
  const s = await stage(options);

  await s.open().contracts.enter();
  s.retitle('loaded');
  await s.save();
  expect(s.status()).toBe('saved');
  expect(await s.titleOnDisk()).toBe('loaded');
  s.st.log = [];

  return s;
}
