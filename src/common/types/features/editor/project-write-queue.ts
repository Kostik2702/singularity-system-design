import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project, ProjectResult } from '@/common/types/storage/project';

export interface ProjectWriteQueueOptions {
  storage: StorageAdapter;
  initial: Project;
  /** Called after every successful `change`, before its promise settles. */
  onProject: (project: Project) => void;
  /**
   * Every answer of a `change`, before `onProject`. `wrote`: it gave a new project, so
   * `project.json` was written and what it says of lost schemas is complete.
   */
  onAnswer?: (result: ProjectResult<unknown>, wrote: boolean) => void;
}

/**
 * Every repository call rewrites `project.json` from the project it is given, so each call must
 * start from the result of the previous one.
 */
export interface ProjectWriteQueue {
  /** As the last successful change left it. */
  project(): Project;
  /** A failed task does not stop the queue. */
  enqueue<T>(task: () => Promise<T>): Promise<T>;
  /** The call gets the current project; on success the project becomes `toProject(value)`. */
  change<T>(
    call: (project: Project) => Promise<ProjectResult<T>>,
    toProject: (value: T) => Project,
  ): Promise<ProjectResult<T>>;
  /** Waits for the tasks queued up to this call, failed ones too. */
  idle(): Promise<void>;
}
