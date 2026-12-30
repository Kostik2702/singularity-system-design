// The screen of a project over a folder that another program changes. The schema X is open, its contracts are loaded,
// and its edge `e_1` has one contract whose responsibility a reversal turns round.
import { expect, vi } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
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
import { docOf } from './move';

export const CONTRACTS_PATH_X = contractsFileOf(SCHEMA_X.file);
export function waitUntil(check: () => void | Promise<void>) {
  return vi.waitFor(check, { timeout: 5000, interval: 10 });
}

export async function createStage(
  options: {
    autosave?: boolean;
    seeds?: Seed[];
    wrap?: (storage: StorageAdapter, world: World) => StorageAdapter;
  } = {},
) {
  const seeds = options.seeds ?? [SCHEMA_X, SCHEMA_Z];
  const world = await memoryWorld(seeds);

  for (const seed of seeds) {
    const schema = schemaOf(seed.id, seed.name) as unknown as { edges: object[] };

    schema.edges = schema.edges.map((edge) => ({ ...edge, contractCount: 1 }));
    await world.put(seed.file, toJsonText(schema));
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
    storage: options.wrap?.(storage, world) ?? storage,
    initial: project,
    isAutosaveOn: () => options.autosave ?? false,
    onLeave,
  });

  session.start();
  await waitUntil(() => expect(session.getSnapshot().session).not.toBeNull());
  const open = () => session.getSnapshot().session!;
  const editor = () => open().store.getState();
  const dispatch = (command: unknown) =>
    expect(editor().dispatch(command as never)).toMatchObject({ ok: true });
  const json = async (file: string) => JSON.parse(await world.get(file)) as never;

  return {
    world,
    storage,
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
      await waitUntil(() => expect(session.getSnapshot().leaveQuestion).not.toBeNull());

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
    async titleOnDisk(file = CONTRACTS_PATH_X): Promise<string | null> {
      const isThere = await world.has(file);

      if (!isThere) {
        return null;
      }

      const doc: { edges: { e_1?: { title?: string }[] } } = await json(file);

      return doc.edges.e_1?.[0]?.title ?? null;
    },
    async nodeOnDisk(file = SCHEMA_X.file): Promise<{ x: number; y: number }> {
      return ((await json(file)) as { layout: { nodes: { n_1: { x: number; y: number } } } }).layout
        .nodes.n_1;
    },
    /** Both files of X: which way the edge goes, and which end the contract names. */
    async pair(): Promise<{ from: string; responsibility: string } | null> {
      const isSheetThere = await world.has(SCHEMA_X.file);

      if (!isSheetThere) {
        return null;
      }

      const isContractsThere = await world.has(CONTRACTS_PATH_X);

      if (!isContractsThere) {
        return null;
      }

      const schema: { edges: { from: { node: string } }[] } = await json(SCHEMA_X.file);
      const doc: { edges: { e_1: { responsibility: { from: string } }[] } } =
        await json(CONTRACTS_PATH_X);

      return {
        from: schema.edges[0]!.from.node,
        responsibility: doc.edges.e_1[0]!.responsibility.from,
      };
    },
    copies: async () => (await world.names()).filter((name) => name.endsWith('.bak.json')),
    dropEntry: () => world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id)),
    calls: (from = 0) =>
      storage.log
        .slice(from)
        .map((call) => `${call.op} ${call.path.slice(world.dir.length + 1) || '.'}`),
    /** Right after the contracts of X were written in the pass number `pass` of the next write of them. */
    afterWrite: (act: () => Promise<unknown>, pass = 1) =>
      storage.before({ op: 'readText', ends: 'project.json', nth: pass * 2 }, async () => {
        await act();
      }),
  };
}

export type Stage = Awaited<ReturnType<typeof createStage>>;

/** The stage with the contracts loaded, edited and saved once by this window. */
export async function edited(options: Parameters<typeof createStage>[0] = {}): Promise<Stage> {
  const stage = await createStage(options);

  await stage.open().contracts.enter();
  stage.retitle('loaded');
  await stage.save();
  expect(stage.status()).toBe('saved');
  expect(await stage.titleOnDisk()).toBe('loaded');
  stage.storage.log = [];

  return stage;
}

export function expectSaved(stage: Stage) {
  expect(stage.error()).toBeUndefined();
  expect(stage.status()).toBe('saved');
  expect(stage.open().persistence.hasUnsavedChanges()).toBe(false);
}

export async function openSchemaX(stage: Stage) {
  stage.session.select(SCHEMA_X.id);
  await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_X.id));
  await stage.open().contracts.enter();
  expect(docOf(stage)).not.toBeNull();
}
