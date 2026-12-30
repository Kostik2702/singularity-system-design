// @vitest-environment node
// The screen of the editor comes, closes with its final save, and the project is opened again.
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { openProject } from '@/storage/projects';
import { DIR } from '@tests/editor/reopen/support';
import { track } from './chaos';
import { judge } from './judge';
import type { Closed, Run } from './run';

export function mount(run: Run, project: Project) {
  run.trace.push('mount');
  run.live = createProjectSession({
    storage: run.disk,
    initial: project,
    isAutosaveOn: () => run.settings.autosave,
    onLeave: () => undefined,
  });
  run.live.start();
}

function handleOpened(run: Run, closed: Closed | null, result: ProjectResult<Project>) {
  run.trace.push(result.ok ? 'opened' : `not opened ${result.error.code}`);

  if (run.live === null && run.last === closed) {
    const judged = judge(run, closed, result);

    // Awaited at the end of the run
    judged.catch(() => undefined);
    run.problems.push(judged);

    // The second open of a pair is judged too: the screen comes at the next step
    if (result.ok) {
      run.opened = result.value;
    }
  }
}

export function openNow(run: Run) {
  const closed = run.last;

  if (closed?.closing && !closed.isDone) {
    run.met.underWay += 1;
  }

  void track(run, 'open', openProject(run.disk, DIR)).then((result) =>
    handleOpened(run, closed, result),
  );
}

export function fall(run: Run) {
  const session = run.live!;
  const { session: current, isBusy } = session.getSnapshot();

  if (isBusy) {
    run.met.inOperation += 1;
  }

  if (!run.settings.autosave) {
    run.met.autosaveOff += 1;
  }

  session.dispose();
  // `close` is idempotent: the same final save that `dispose` began
  const closing = current === null ? null : current.persistence.close();
  const closed: Closed = { current, closing, isDone: closing === null, result: null };

  if (closing !== null) {
    void track(run, 'the final save', closing).then((result) => {
      closed.isDone = true;
      closed.result = result;
    });
  }

  // The application takes the screen away with its unsaved work
  void track(run, 'the flush of the closed screen', session.unsavedWork.flush());
  run.last = closed;
  run.live = null;
  run.opened = null;
  openNow(run);

  if (run.random() < 0.4) {
    run.met.twice += 1;
    openNow(run);
  }
}
