// @vitest-environment node
// What the person can do on the screen, and what happens while there is no screen.
import { vi } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import { track } from './chaos';
import { pick } from './run';
import type { Run } from './run';
import { fall, mount, openNow } from './screen';

type Snapshot = ReturnType<ProjectSession['getSnapshot']>;

/** The screen as one action of the person sees it. */
interface Act {
  session: ProjectSession;
  current: Snapshot['session'];
  project: Snapshot['project'];
  some: Snapshot['project']['manifest']['schemas'][number] | undefined;
  isLoading: boolean;
  dispatch: (command: unknown) => unknown;
}

function addNode(run: Run, { dispatch }: Act) {
  const id = `n${run.count}`;

  dispatch({
    type: 'addNode',
    args: { id, type: 'service', name: id, position: { x: 0, y: 0 } },
  });
}

function addContract(run: Run, { dispatch, current }: Act) {
  if (current?.store.getState().contracts.kind === 'ready') {
    dispatch({
      type: 'addContract',
      edgeId: 'e_1',
      contract: { id: `c${run.count}`, form: 'http', method: 'GET', path: `/${run.count}` },
    });
  } else if (current !== null) {
    void track(run, 'enter', current.contracts.enter());
  }
}

function reverse(_: Run, { dispatch, current }: Act) {
  if (current?.store.getState().contracts.kind === 'ready') {
    dispatch({ type: 'reverseEdge', id: 'e_1' });
  }
}

function saveNow(run: Run, { current }: Act) {
  if (current !== null) {
    void track(run, 'save', current.persistence.save());
  }
}

function tick() {
  vi.advanceTimersByTime(1000);
}

function create(run: Run, { session, isLoading }: Act) {
  if (!isLoading) {
    void track(run, 'create', session.create(`new ${run.count}`));
  }
}

function rename(run: Run, { session, some }: Act) {
  if (some !== undefined) {
    void track(run, 'rename', session.rename(some.id, `name ${run.count}`));
  }
}

function remove(run: Run, { session, some, project }: Act) {
  if (some !== undefined && project.manifest.schemas.length > 1) {
    void track(run, 'remove', session.remove(some.id));
  }
}

function select(_: Run, { session, some, isLoading }: Act) {
  if (some !== undefined && !isLoading) {
    session.select(some.id);
  }
}

function toggleAutosave(run: Run) {
  run.settings.autosave = !run.settings.autosave;
}

function flush(run: Run, { session }: Act) {
  void track(run, 'flush', session.unsavedWork.flush());
}

function undo(_: Run, { current }: Act) {
  current?.store.getState().undo();
}

/** By the number drawn; a number past the list closes the screen. */
const ACTIONS: ((run: Run, screen: Act) => void)[] = [
  ...[addNode, addNode, addContract, addContract, reverse, saveNow, tick],
  ...[create, rename, remove, select, toggleAutosave, flush, undo],
];

function actWithoutScreen(run: Run) {
  if (run.opened !== null && run.random() < 0.6) {
    mount(run, run.opened);
  } else if (!run.pending.has('open')) {
    openNow(run);
  }
}

export function act(run: Run) {
  if (run.live === null) {
    actWithoutScreen(run);

    return;
  }

  const session: ProjectSession = run.live;
  const { session: current, project, isBusy, isLoading, leaveQuestion } = session.getSnapshot();
  // The sheet is inert while an operation runs (`isBusy`), so nothing is edited then
  const dispatch = (command: unknown) =>
    isBusy ? undefined : current?.store.getState().dispatch(command as EditorCommand);
  const some = project.manifest.schemas[pick(run, Math.max(1, project.manifest.schemas.length))];

  run.count += 1;
  const what = pick(run, 16);

  run.trace.push(`act ${what}${isBusy ? ' busy' : ''}`);

  if (leaveQuestion !== null && run.random() < 0.7) {
    session.answerLeave((['save', 'discard', 'cancel'] as const)[pick(run, 3)]!);

    return;
  }

  // No way out while the first schema is still being read: that read would then replace what was opened meanwhile,
  // on any disk and without a closed screen, which is not what this suite is about
  const action = ACTIONS[what] ?? fall;

  action(run, { session, current, project, some, isLoading, dispatch });
}
