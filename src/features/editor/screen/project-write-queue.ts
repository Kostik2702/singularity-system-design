import type { StorageAdapter } from '../../../storage/adapter';
import { trackProjectWrite, type Project, type ProjectResult } from '../../../storage/projects';

export interface ProjectWriteQueueOptions {
  storage: StorageAdapter;
  initial: Project;
  /** Called with the new project after every successful `change`, before its promise settles. */
  onProject: (project: Project) => void;
  /**
   * Every answer of a `change`, before `onProject`; `wrote`: it passed and gave a new project, so `project.json`
   * was written and what it says of lost schemas is complete (SSD-835).
   */
  onAnswer?: (result: ProjectResult<unknown>, wrote: boolean) => void;
}

/**
 * Every change of the project goes through one queue, because each repository call rewrites
 * `project.json` from the project value it is given: a call must start from the result of the previous one.
 */
export interface ProjectWriteQueue {
  /** The project as the last successful change left it. */
  project(): Project;
  /** Runs `task` after every task queued before it; a failed task does not stop the queue. */
  enqueue<T>(task: () => Promise<T>): Promise<T>;
  /** Queues a repository call that gets the current project; on success the project becomes `toProject(value)`. */
  change<T>(
    call: (project: Project) => Promise<ProjectResult<T>>,
    toProject: (value: T) => Project,
  ): Promise<ProjectResult<T>>;
  /** Settles when every task queued up to this call is done, whether it failed or not. */
  idle(): Promise<void>;
}

export function createProjectWriteQueue(options: ProjectWriteQueueOptions): ProjectWriteQueue {
  const { storage, onProject, onAnswer } = options;
  let project = options.initial;
  let tail: Promise<void> = Promise.resolve();

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);

    tail = run.then(
      () => undefined,
      () => undefined,
    );
    // The task reaches the storage a moment later, and a screen that opens the same project in that
    // moment (the retry after a crash of the sheet) has to wait for it: the storage queue cannot know yet.
    trackProjectWrite(storage, project.dir, run);

    return run;
  };

  return {
    project: () => project,
    enqueue,
    change: (call, toProject) =>
      enqueue(async () => {
        const result = await call(project);

        if (result.ok) {
          const before = project;

          project = toProject(result.value);
          onAnswer?.(result, project !== before);
          onProject(project);
        } else {
          onAnswer?.(result, false);
        }

        return result;
      }),
    idle: () => tail,
  };
}
