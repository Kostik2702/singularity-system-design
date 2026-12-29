import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project, ProjectResult } from '@/common/types/storage/project';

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
