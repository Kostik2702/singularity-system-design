import type {
  ProjectWriteQueueOptions,
  ProjectWriteQueue,
} from '../../../common/types/features/editor/project-write-queue';
import { trackProjectWrite } from '../../../storage/projects';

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
        const before = project;

        if (result.ok) {
          project = toProject(result.value);
        }

        const hasWritten = project !== before;

        onAnswer?.(result, hasWritten);

        if (result.ok) {
          onProject(project);
        }

        return result;
      }),
    idle: () => tail,
  };
}
