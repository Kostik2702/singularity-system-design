// @vitest-environment node
// Random runs where any disk call may be parked or refused: everything ends, no temporary file of a running write is
// deleted, and a final save has landed before an open gives its result or has been told of.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { Session } from '@/common/types/features/editor/project-session';
import type { Project, ProjectResult } from '@/common/types/storage/project';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { StorageError } from '@/storage/errors';
import { contractsFileOf, loadContracts, loadSchema, openProject } from '@/storage/projects';
import { DIR, TempDisk, calm, folder, idsOf, ok, putProject } from './support';

const RUNS = 400;
const STEPS = 45;

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** How often the runs met what they are for: a run that never met it would prove nothing. */
const met = {
  underWay: 0,
  failed: 0,
  landed: 0,
  inOperation: 0,
  twice: 0,
  autosaveOff: 0,
  left: 0,
};

beforeAll(async () => {
  // the lazy parts are loaded beforehand, so a run takes the same course every time
  await import('@/features/editor/screen/session-contracts');
  await import('@/storage/projects/contracts');
});
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

interface Closed {
  current: Session | null;
  closing: Promise<{ ok: boolean }> | null;
  done: boolean;
  result: { ok: boolean } | null;
}

type LiveSession = ReturnType<typeof createProjectSession>;
type Snapshot = ReturnType<LiveSession['getSnapshot']>;

interface Act {
  session: LiveSession;
  current: Snapshot['session'];
  project: Snapshot['project'];
  some: Snapshot['project']['manifest']['schemas'][number] | undefined;
  isLoading: boolean;
  dispatch: (command: unknown) => unknown;
}

/** Lets every parked operation go until nothing that was started is left. */
async function drain(pending: Map<string, number>, parked: (() => void)[], letGo: () => void) {
  for (let i = 0; i < 40 && (pending.size > 0 || parked.length > 0); i += 1) {
    while (parked.length > 0) {
      letGo();
    }

    await calm(20);
  }
}

async function run(seed: number): Promise<void> {
  const random = mulberry32(seed);
  const pick = (total: number) => Math.floor(random() * total);
  const trace: string[] = [];
  const say = (what: string) => `seed ${seed}: ${what}\n${trace.join(' | ')}`;
  const disk = new TempDisk();

  await putProject(disk.inner, DIR);
  const files = folder(disk.inner, DIR);

  const parked: (() => void)[] = [];
  let chaos = true;

  disk.before = async (op, path, stage) => {
    if (!chaos) {
      return;
    }

    const dice = random();
    const writes = op === 'writeText' || op === 'writeBytes';

    if (dice < (writes ? 0.35 : 0.12)) {
      trace.push(`park ${op} ${path.slice(DIR.length)} ${stage}`);
      await new Promise<void>((resolve) => parked.push(resolve));
    }

    if (random() < (writes ? 0.07 : 0.015)) {
      trace.push(`refuse ${op} ${path.slice(DIR.length)} ${stage}`);

      throw new StorageError('io', `refused: ${path}`, { path });
    }
  };

  const letGo = () => {
    if (parked.length > 0) {
      parked.splice(pick(parked.length), 1)[0]!();
    }
  };

  /** Everything that was started and must end. */
  const pending = new Map<string, number>();
  const track = <Value>(what: string, promise: Promise<Value>): Promise<Value> => {
    pending.set(what, (pending.get(what) ?? 0) + 1);
    const done = () => {
      const left = pending.get(what)! - 1;

      if (left === 0) {
        pending.delete(what);
      } else {
        pending.set(what, left);
      }
    };

    promise.then(done, done);

    return promise;
  };

  const settings = { autosave: random() < 0.75 };
  let live: ReturnType<typeof createProjectSession> | null = null;
  let last: Closed | null = null;
  let opened: Project | null = null;
  let count = 0;
  const problems: Promise<void>[] = [];

  const mount = (project: Project) => {
    trace.push('mount');
    live = createProjectSession({
      storage: disk,
      initial: project,
      isAutosaveOn: () => settings.autosave,
      onLeave: () => undefined,
    });
    live.start();
  };

  /** What an open that has just ended gave, against the screen that had closed before it was called. */
  const judge = async (closed: Closed | null, result: ProjectResult<Project>) => {
    if (closed === null || closed.closing === null) {
      return;
    }

    expect(closed.done, say('the open ended before the final save')).toBe(true);

    if (!result.ok) {
      return;
    }

    const { schemas } = await files.manifest();

    for (const entry of result.value.manifest.schemas) {
      expect(schemas, say('an entry was replaced after the open')).toContainEqual(entry);
    }

    const { store, persistence, schemaId } = closed.current!;

    if (!closed.result!.ok) {
      met.failed += 1;
      expect(persistence.lastError, say('a failed final save without a reason')).not.toBeNull();
      expect(persistence.hasUnsavedChanges(), say('a failed final save is called saved')).toBe(
        true,
      );

      return;
    }

    const entry = schemas.find((listedEntry) => listedEntry.id === schemaId);

    if (persistence.hasUnsavedChanges() || entry === undefined) {
      return;
    }

    met.landed += 1;
    const state = store.getState();

    expect(await files.nodes(entry.file), say('nodes')).toEqual(
      state.schema.nodes.map((node) => node.name),
    );
    expect(await files.from(entry.file), say('direction')).toBe(state.schema.edges[0]?.from.node);

    if (state.contracts.kind !== 'ready') {
      return;
    }

    await expectContracts(idsOf(state.contracts.doc), entry.file);
  };

  // a schema without contracts has no file of them
  const expectContracts = async (ids: unknown, schemaFile: string) => {
    const file = contractsFileOf(schemaFile);
    const isThere = await disk.inner.exists(`${DIR}/${file}`);
    const written = isThere ? await files.contracts(file) : [];

    expect(written, say('contracts')).toEqual(ids);
  };

  const openNow = () => {
    const closed = last;

    if (closed?.closing && !closed.done) {
      met.underWay += 1;
    }

    void track('open', openProject(disk, DIR)).then((result) => {
      trace.push(result.ok ? 'opened' : `not opened ${result.error.code}`);

      if (live === null && last === closed) {
        const judged = judge(closed, result);

        // awaited at the end of the run
        judged.catch(() => undefined);
        problems.push(judged);

        // the second open of a pair is judged too: the screen comes at the next step
        if (result.ok) {
          opened = result.value;
        }
      }
    });
  };

  const fall = () => {
    const session = live!;
    const { session: current, isBusy: busy } = session.getSnapshot();

    if (busy) {
      met.inOperation += 1;
    }

    if (!settings.autosave) {
      met.autosaveOff += 1;
    }

    session.dispose();
    // `close` is idempotent: the same final save that `dispose` began
    const closing = current === null ? null : current.persistence.close();
    const closed: Closed = { current, closing, done: closing === null, result: null };

    if (closing !== null) {
      void track('the final save', closing).then((result) => {
        closed.done = true;
        closed.result = result;
      });
    }

    // the application takes the screen away with its unsaved work
    void track('the flush of the closed screen', session.unsavedWork.flush());
    last = closed;
    live = null;
    opened = null;
    openNow();

    if (random() < 0.4) {
      met.twice += 1;
      openNow();
    }
  };

  /** What the person can do on the screen, by the number drawn; a number past the list closes the screen. */
  const addNode = ({ dispatch }: Act) => {
    dispatch({
      type: 'addNode',
      args: { id: `n${count}`, type: 'service', name: `n${count}`, position: { x: 0, y: 0 } },
    });
  };

  const addContract = ({ dispatch, current }: Act) => {
    if (current?.store.getState().contracts.kind === 'ready') {
      dispatch({
        type: 'addContract',
        edgeId: 'e_1',
        contract: { id: `c${count}`, form: 'http', method: 'GET', path: `/${count}` },
      });
    } else if (current !== null) {
      void track('enter', current.contracts.enter());
    }
  };

  const reverse = ({ dispatch, current }: Act) => {
    if (current?.store.getState().contracts.kind === 'ready') {
      dispatch({ type: 'reverseEdge', id: 'e_1' });
    }
  };

  const saveNow = ({ current }: Act) => {
    if (current !== null) {
      void track('save', current.persistence.save());
    }
  };

  const tick = () => {
    vi.advanceTimersByTime(1000);
  };

  const create = ({ session, isLoading }: Act) => {
    if (!isLoading) {
      void track('create', session.create(`new ${count}`));
    }
  };

  const rename = ({ session, some }: Act) => {
    if (some !== undefined) {
      void track('rename', session.rename(some.id, `name ${count}`));
    }
  };

  const remove = ({ session, some, project }: Act) => {
    if (some !== undefined && project.manifest.schemas.length > 1) {
      void track('remove', session.remove(some.id));
    }
  };

  const select = ({ session, some, isLoading }: Act) => {
    if (some !== undefined && !isLoading) {
      session.select(some.id);
    }
  };

  const toggleAutosave = () => {
    settings.autosave = !settings.autosave;
  };

  const flush = ({ session }: Act) => {
    void track('flush', session.unsavedWork.flush());
  };

  const undo = ({ current }: Act) => {
    current?.store.getState().undo();
  };

  const ACTIONS: ((screen: Act) => void)[] = [
    ...[addNode, addNode, addContract, addContract, reverse, saveNow, tick],
    ...[create, rename, remove, select, toggleAutosave, flush, undo],
  ];

  const actWithoutScreen = () => {
    if (opened !== null && random() < 0.6) {
      mount(opened);
    } else if (!pending.has('open')) {
      openNow();
    }
  };

  const act = () => {
    if (live === null) {
      actWithoutScreen();

      return;
    }

    const session: ReturnType<typeof createProjectSession> = live;
    const {
      session: current,
      project,
      isBusy: busy,
      isLoading,
      leaveQuestion,
    } = session.getSnapshot();
    // the sheet is inert while an operation runs (`isBusy`), so nothing is edited then
    const dispatch = (command: unknown) =>
      busy ? undefined : current?.store.getState().dispatch(command as EditorCommand);
    const some = project.manifest.schemas[pick(Math.max(1, project.manifest.schemas.length))];

    count += 1;
    const what = pick(16);

    trace.push(`act ${what}${busy ? ' busy' : ''}`);

    if (leaveQuestion !== null && random() < 0.7) {
      session.answerLeave((['save', 'discard', 'cancel'] as const)[pick(3)]!);

      return;
    }

    // no way out while the first schema is still being read: that read would then replace what was opened meanwhile,
    // on any disk and without a closed screen, which is not what this suite is about
    const action = ACTIONS[what] ?? fall;

    action({ session, current, project, some, isLoading, dispatch });
  };

  await disk.inner.writeText(`${DIR}/schemas/.x.json.left.tmp`, 'left');
  mount(ok(await openProject(new TempDisk(disk.inner), DIR)));

  for (let step = 0; step < STEPS; step += 1) {
    act();

    // now and then nothing has a chance to run between two actions
    if (random() < 0.7) {
      await calm(1 + pick(4));
    }

    if (random() < 0.45) {
      letGo();
    }

    expect(disk.stolen, say('the temporary file of a running write was deleted')).toEqual([]);
  }

  // nothing is parked or refused any more
  if (live !== null) {
    if (random() < 0.3) {
      await disk.inner.writeText(`${DIR}/.project.json.left.tmp`, 'left');
    }

    fall();
  }

  chaos = false;
  await drain(pending, parked, letGo);

  expect([...pending.keys()], say('something never ended')).toEqual([]);
  await Promise.all(problems);
  expect(disk.stolen, say('the temporary file of a running write was deleted')).toEqual([]);

  const project = ok(await openProject(disk, DIR));

  met.left += 1;
  expect(await files.temps(), say('leftovers after an open')).toEqual([]);
  expect(project.manifest, say('the project opened last')).toEqual(await files.manifest());

  for (const entry of project.manifest.schemas) {
    ok(await loadSchema(disk, project, entry.id));
    ok(await loadContracts({ adapter: disk, project }, entry.id));
  }
}

it(`${RUNS} random runs`, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) {
    await run(seed);
  }

  // the runs met what they are for, many times each
  for (const [what, times] of Object.entries(met)) {
    expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(RUNS / 10);
  }
}, 240_000);
