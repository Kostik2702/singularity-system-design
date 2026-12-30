// SSD-822 (tester): a way out and the close of the window over a reversal that waits for the contracts. The project
// session, the guard of the window and the hook of the sheet are the real ones; only the storage is scripted.
import { act, render } from '@testing-library/react';
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { expect, vi } from 'vitest';
import { createCloseGuard } from '@/app/close-guard';
import type { ProjectSession } from '@/common/types/features/editor/project-session';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { EditorProvider } from '@/editor';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { useReversalGate, useSessionCommands } from '@/features/editor/screen/use-session-commands';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';

function fixedNow() {
  return new Date(2020, 0, 2, 12);
}

const realImmediate = setImmediate;

/** Everything that needs no clock is over: turns of the loop, never the (possibly fake) timers. */
export async function calm(turns = 40): Promise<void> {
  await act(async () => {
    for (let i = 0; i < turns; i += 1) {
      await new Promise<void>((done) => realImmediate(done));
    }
  });
}

/** The fake clock goes on by `ms`, and what that started is over. */
export async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await calm();
}

/** The edge `e1` and its contract, as the two files name them. */
export const DIRECT = { from: 'a', side: { from: 'FROM-A', to: 'TO-B' } };
export const REVERSED = { from: 'b', side: { from: 'TO-B', to: 'FROM-A' } };

const E1: SchemaEdge = {
  id: 'e1',
  type: 'http',
  from: { node: 'a' },
  to: { node: 'b' },
  contractCount: 1,
};

/** After the reversal of `e1` this one goes the same way between the same nodes. */
export const TWIN: SchemaEdge = { id: 'e2', type: 'http', from: { node: 'b' }, to: { node: 'a' } };

export function contractsText(schemaId: string, patch: object = {}, file: object = {}) {
  return `${JSON.stringify({
    formatVersion: 1,
    schemaId,
    edges: {
      e1: [
        {
          id: 'c1',
          form: 'http',
          method: 'GET',
          path: '/x',
          responsibility: DIRECT.side,
          ...patch,
        },
      ],
    },
    ...file,
  })}\n`;
}

type Commands = ReturnType<typeof useSessionCommands>;
interface SheetProps {
  model: ProjectSession;
  /** The commands of the open sheet as they are after every draw. */
  onCommands(commands: Commands): void;
}

function CommandsOf({ model, onCommands }: SheetProps) {
  const session = model.getSnapshot().session!;
  const reversal = useReversalGate();
  const commands = useSessionCommands({
    session,
    isBusy: model.getSnapshot().isBusy,
    report: model.report,
    canvas: { screenToSheet: (point) => point },
    sheetRef: { current: null },
    measureCorner: () => (corner) => corner,
    reversal,
  });

  useLayoutEffect(() => onCommands(commands));

  return null;
}

/** The sheet as the screen mounts it: one for every opening of a schema, gone with it. */
function Sheet({ model, onCommands }: SheetProps) {
  const { session } = useSyncExternalStore(model.subscribe, model.getSnapshot);

  if (session === null) {
    return null;
  }

  return (
    <EditorProvider key={session.key} store={session.store}>
      <CommandsOf model={model} onCommands={onCommands} />
    </EditorProvider>
  );
}

interface Options {
  autosave?: boolean;
  /** The contracts file of Alpha as text; null: there is none. */
  contracts?: string | null | ((ids: Record<'alpha' | 'beta', string>) => string);
  twin?: boolean;
}

export async function stand(options: Options = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: fixedNow }),
  );
  const ids = { alpha: '', beta: '', gamma: '' };

  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    const made = unwrap(await createSchema({ adapter: storage, project }, name, { now: fixedNow }));

    ids[name.toLowerCase() as keyof typeof ids] = made.schema.id;

    const edgesOf = () => {
      if (name !== 'Alpha') {
        return [{ ...E1, contractCount: undefined }];
      }

      if (options.twin) {
        return [E1, TWIN];
      }

      return [E1];
    };

    const edges = edgesOf();

    const schema = blankSchema({
      id: made.schema.id,
      name,
      nodes: [
        { id: 'a', type: 'service', name: 'A' },
        { id: 'b', type: 'service', name: 'B' },
      ],
      edges: edges.map((edge) => JSON.parse(JSON.stringify(edge)) as SchemaEdge),
      layout: {
        nodes: { a: { x: 0, y: 0 }, b: { x: 240, y: 0 } },
        edges: Object.fromEntries(edges.map((edge) => [edge.id, { waypoints: [] }])),
      },
    });

    project = unwrap(
      await saveSchema({ adapter: storage, project: made.project }, schema, { now: fixedNow }),
    );
  }

  const at = (file: string) => storage.join(project.dir, file);
  const fileOf = (id: string) =>
    at(project.manifest.schemas.find((entry) => entry.id === id)!.file);
  const paths = {
    schema: fileOf(ids.alpha),
    contracts: contractsFileOf(fileOf(ids.alpha)),
    beta: fileOf(ids.beta),
    gamma: fileOf(ids.gamma),
    manifest: at('project.json'),
  };

  const givenText = () => {
    if (typeof options.contracts === 'function') {
      return options.contracts(ids);
    }

    if (options.contracts === undefined) {
      return contractsText(ids.alpha);
    }

    return options.contracts;
  };

  const given = givenText();

  if (given !== null) {
    await storage.inner.writeText(paths.contracts, given);
  }

  const setting = { autosave: options.autosave ?? true };
  const events: string[] = [];
  const onLeave = vi.fn(() => {
    events.push(`left at ${storage.log.length}`);
  });
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => setting.autosave,
    onLeave,
  });
  // every question and every bar the user was shown, in order
  const questions: { name: string; error: Error | null; hasHalfSavedLink?: boolean }[] = [];
  const notices: string[] = [];
  let last = session.getSnapshot();

  session.subscribe(() => {
    const now = session.getSnapshot();

    if (now.leaveQuestion !== null && last.leaveQuestion === null) {
      questions.push(now.leaveQuestion);
    }

    if (now.notice !== null && now.notice !== last.notice) {
      notices.push(now.notice.kind);
    }

    last = now;
  });
  session.start();
  await vi.waitFor(() => expect(session.getSnapshot().session).not.toBeNull(), { interval: 1 });
  const box = {} as { commands: Commands };
  const keepCommands = (commands: Commands) => {
    box.commands = commands;
  };

  const view = render(<Sheet model={session} onCommands={keepCommands} />);

  await calm(2);
  const alpha = session.getSnapshot().session!;
  const before = storage.log.length;

  const calls = (from = before) =>
    storage.log
      .slice(from)
      .map((call) => `${call.op} ${call.path.slice(project.dir.length + 1) || '.'}`);
  const text = async (path: string) =>
    (await storage.inner.exists(path)) ? await storage.inner.readText(path) : null;
  const files = async () => ({
    schema: await text(paths.schema),
    contracts: await text(paths.contracts),
  });
  const initial = await files();
  const doc = async <Value,>(path: string) => JSON.parse((await text(path))!) as Value;

  type SchemaDoc = { name: string; edges: SchemaEdge[]; nodes: { id: string; name: string }[] };

  const guard = createCloseGuard({
    getWork: () => session.unsavedWork,
    isAutosaveOn: () => setting.autosave,
  });
  // every question of the window, in order; a question that only changes its text is one
  const windowAsked: string[] = [];
  let shown: string | null = null;

  guard.subscribe(() => {
    const { open, kind } = guard.getState();
    const now = open ? (kind ?? 'unsaved') : null;

    if (now !== null && now !== shown) {
      windowAsked.push(now);
    }

    shown = now;
  });
  const closeWindow = () => {
    const seen = { settled: false, prevented: false };

    void guard
      .onCloseRequest({
        preventDefault: () => {
          seen.prevented = true;
        },
      } as never)
      .then(() => {
        seen.settled = true;
      });

    return {
      get state() {
        if (!seen.settled) {
          return 'deciding';
        }

        if (seen.prevented) {
          return 'stays';
        }

        return 'closed';
      },
    };
  };

  const editor = () => alpha.store.getState();
  const rig = {
    storage,
    session,
    alpha,
    ids,
    paths,
    setting,
    events,
    onLeave,
    questions,
    notices,
    view,
    box,
    guard,
    windowAsked,
    closeWindow,
    calls,
    files,
    initial,
    text,
    doc,
    editor,
    mark: () => storage.log.length,
    window: () => {
      const { open, kind } = guard.getState();

      return open ? (kind ?? 'unsaved') : null;
    },
    unload: () => {
      const event = { preventDefault: vi.fn(), returnValue: undefined };

      guard.onBeforeUnload(event as never);

      return event.preventDefault.mock.calls.length > 0;
    },
    openId: () => session.getSnapshot().session?.schemaId ?? null,
    notice: () => session.getSnapshot().notice,
    question: () => session.getSnapshot().leaveQuestion,
    from: () => editor().schema.edges.find((edge) => edge.id === 'e1')?.from.node,
    nameOfSchemaA: () => editor().schema.nodes.find((node) => node.id === 'a')?.name,
    schemas: async () =>
      (await doc<{ schemas: { id: string; name: string }[] }>(paths.manifest)).schemas.map(
        (schema) => schema.name,
      ),
    /** Both files of Alpha: which way `e1` goes and who answers for what. */
    async pair() {
      const schema = await doc<SchemaDoc>(paths.schema);
      const contracts = await doc<{ edges: { e1: { responsibility: object }[] } }>(paths.contracts);

      return {
        from: schema.edges.find((edge) => edge.id === 'e1')?.from.node,
        side: contracts.edges.e1[0]!.responsibility,
      };
    },
    schemaOnDisk: () => doc<SchemaDoc>(paths.schema),
    dispatch: (command: unknown) =>
      act(() => {
        expect(editor().dispatch(command as never)).toMatchObject({ ok: true });
      }),
    rename: (name: string) => rig.dispatch({ type: 'updateNode', id: 'a', patch: { name } }),
    /** "Reverse" pressed on `e1`; an exception of the read is the caller's own event and is not looked at here. */
    press: () =>
      act(() => {
        void box.commands.reverseEdge('e1')?.catch(() => undefined);
      }),
    /** "Reverse" pressed, the read of the contracts of Alpha is parked. */
    async wait() {
      const held = storage.hold('readText', (filePath) => filePath === paths.contracts);

      await rig.press();
      await held.reached;
      await calm();
      expect(box.commands.isReversePending).toBe(true);
      expect(calls().filter((call) => call === READ_CONTRACTS)).toHaveLength(1);

      return held;
    },
    reads: (path = paths.contracts, from = before) =>
      storage.log.slice(from).filter((call) => call.op === 'readText' && call.path === path).length,
    async release(held: { release(): void }) {
      held.release();
      await calm();
    },
    answer: async (answer: 'save' | 'discard' | 'cancel') => {
      act(() => session.answerLeave(answer));
      await calm();
    },
    answerWindow: async (answer: 'save' | 'discard' | 'cancel' | 'wait') => {
      act(() => guard.answer(answer));
      await calm();
    },
    async go(way: Way): Promise<void> {
      act(() => WAYS[way].go(rig));
      await calm();
    },
    taken: (way: Way): boolean => WAYS[way].taken(rig),
  };

  return rig;
}

export type Stand = Awaited<ReturnType<typeof stand>>;

export const READ_CONTRACTS = 'readText schemas/alpha.contracts.json';
export const WRITE_CONTRACTS = 'writeText schemas/alpha.contracts.json';
export const WRITE_SCHEMA = 'writeText schemas/alpha.json';

export type Way = 'to the projects' | 'open Beta' | 'create';
const WAYS: Record<Way, { go(rig: Stand): void; taken(rig: Stand): boolean }> = {
  'to the projects': {
    go: (rig) => rig.session.leave(),
    taken: (rig) => rig.onLeave.mock.calls.length > 0,
  },
  'open Beta': {
    go: (rig) => rig.session.select(rig.ids.beta),
    taken: (rig) => rig.openId() === rig.ids.beta,
  },
  create: {
    go: (rig) => {
      void rig.session.create('Delta');
    },
    taken: (rig) => rig.session.getSnapshot().session?.store.getState().schema.name === 'Delta',
  },
};

export const ALL_WAYS = Object.keys(WAYS) as Way[];

/** Parks the next write of the file. */
export function holdWrite(rig: Stand, path: string) {
  return rig.storage.hold('writeText', (filePath) => filePath === path);
}
