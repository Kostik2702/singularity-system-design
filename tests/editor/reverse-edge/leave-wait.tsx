// SSD-822 (tester): a way out and the close of the window over a reversal that waits for the contracts. The project
// session, the guard of the window and the hook of the sheet are the real ones; only the storage is scripted.
import { act, render } from '@testing-library/react';
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { expect, vi } from 'vitest';
import { createCloseGuard } from '../../../src/app/close-guard';
import type { ProjectSession } from '../../../src/common/types/features/editor/project-session';
import type { SchemaEdge } from '../../../src/common/types/model/schema/schema';
import { EditorProvider } from '../../../src/editor';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import {
  useReversalGate,
  useSessionCommands,
} from '../../../src/features/editor/screen/use-session-commands';
import { blankSchema } from '../../../src/model/fixtures';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveSchema,
} from '../../../src/storage/projects';
import { unwrap } from '../../../src/storage/testing/results';
import { ScriptedStorage } from '../../../src/storage/testing/scripted-storage';

const NOW = () => new Date(2020, 0, 2, 12);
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
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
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

export const contractsText = (schemaId: string, patch: object = {}, file: object = {}) =>
  `${JSON.stringify({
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
    busy: model.getSnapshot().busy,
    report: model.report,
    canvas: { screenToSheet: (p) => p },
    sheetRef: { current: null },
    measureCorner: () => (c) => c,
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
  let project = unwrap(await createProject(storage, '/p', 'Chat', { now: NOW }));
  const ids = { alpha: '', beta: '', gamma: '' };

  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    const made = unwrap(await createSchema(storage, project, name, { now: NOW }));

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
      edges: edges.map((e) => JSON.parse(JSON.stringify(e)) as SchemaEdge),
      layout: {
        nodes: { a: { x: 0, y: 0 }, b: { x: 240, y: 0 } },
        edges: Object.fromEntries(edges.map((e) => [e.id, { waypoints: [] }])),
      },
    });

    project = unwrap(await saveSchema(storage, made.project, schema, { now: NOW }));
  }

  const at = (file: string) => storage.join(project.dir, file);
  const fileOf = (id: string) => at(project.manifest.schemas.find((e) => e.id === id)!.file);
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
  const onLeave = vi.fn(() => void events.push(`left at ${storage.log.length}`));
  const session = createProjectSession({
    storage,
    initial: project,
    getAutosave: () => setting.autosave,
    onLeave,
  });
  // every question and every bar the user was shown, in order
  const questions: { name: string; error: Error | null; linkedHalfSaved?: boolean }[] = [];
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
  const view = render(
    <Sheet model={session} onCommands={(commands) => void (box.commands = commands)} />,
  );

  await calm(2);
  const alpha = session.getSnapshot().session!;
  const before = storage.log.length;

  const calls = (from = before) =>
    storage.log.slice(from).map((c) => `${c.op} ${c.path.slice(project.dir.length + 1) || '.'}`);
  const text = async (path: string) =>
    (await storage.inner.exists(path)) ? await storage.inner.readText(path) : null;
  const files = async () => ({
    schema: await text(paths.schema),
    contracts: await text(paths.contracts),
  });
  const initial = await files();
  const doc = async <T,>(path: string) => JSON.parse((await text(path))!) as T;

  type SchemaDoc = { name: string; edges: SchemaEdge[]; nodes: { id: string; name: string }[] };

  const guard = createCloseGuard({
    getWork: () => session.unsavedWork,
    getAutosave: () => setting.autosave,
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
      .onCloseRequest({ preventDefault: () => void (seen.prevented = true) } as never)
      .then(() => (seen.settled = true));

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
  const t = {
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
    from: () => editor().schema.edges.find((e) => e.id === 'e1')?.from.node,
    nameOfA: () => editor().schema.nodes.find((n) => n.id === 'a')?.name,
    schemas: async () =>
      (await doc<{ schemas: { id: string; name: string }[] }>(paths.manifest)).schemas.map(
        (e) => e.name,
      ),
    /** Both files of Alpha: which way `e1` goes and who answers for what. */
    async pair() {
      const schema = await doc<SchemaDoc>(paths.schema);
      const contracts = await doc<{ edges: { e1: { responsibility: object }[] } }>(paths.contracts);

      return {
        from: schema.edges.find((e) => e.id === 'e1')?.from.node,
        side: contracts.edges.e1[0]!.responsibility,
      };
    },
    schemaOnDisk: () => doc<SchemaDoc>(paths.schema),
    dispatch: (command: unknown) =>
      act(() => void expect(editor().dispatch(command as never)).toMatchObject({ ok: true })),
    rename: (name: string) => t.dispatch({ type: 'updateNode', id: 'a', patch: { name } }),
    /** "Reverse" pressed on `e1`; an exception of the read is the caller's own event and is not looked at here. */
    press: () =>
      act(() => {
        void box.commands.reverseEdge('e1')?.catch(() => undefined);
      }),
    /** "Reverse" pressed, the read of the contracts of Alpha is parked. */
    async wait() {
      const held = storage.hold('readText', (p) => p === paths.contracts);

      await t.press();
      await held.reached;
      await calm();
      expect(box.commands.reversePending).toBe(true);
      expect(calls().filter((c) => c === READ_C)).toHaveLength(1);

      return held;
    },
    reads: (path = paths.contracts, from = before) =>
      storage.log.slice(from).filter((c) => c.op === 'readText' && c.path === path).length,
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
      act(() => WAYS[way].go(t));
      await calm();
    },
    taken: (way: Way): boolean => WAYS[way].taken(t),
  };

  return t;
}

export type Stand = Awaited<ReturnType<typeof stand>>;

export const READ_C = 'readText schemas/alpha.contracts.json';
export const WRITE_C = 'writeText schemas/alpha.contracts.json';
export const WRITE_S = 'writeText schemas/alpha.json';

export type Way = 'to the projects' | 'open Beta' | 'create';
const WAYS: Record<Way, { go(t: Stand): void; taken(t: Stand): boolean }> = {
  'to the projects': {
    go: (t) => t.session.leave(),
    taken: (t) => t.onLeave.mock.calls.length > 0,
  },
  'open Beta': {
    go: (t) => t.session.select(t.ids.beta),
    taken: (t) => t.openId() === t.ids.beta,
  },
  create: {
    go: (t) => void t.session.create('Delta'),
    taken: (t) => t.session.getSnapshot().session?.store.getState().schema.name === 'Delta',
  },
};

export const ALL_WAYS = Object.keys(WAYS) as Way[];

/** Parks the next write of the file. */
export const holdWrite = (t: Stand, path: string) => t.storage.hold('writeText', (p) => p === path);
