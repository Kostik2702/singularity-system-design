import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts/session-contracts-context';
import type {
  ContractsWriteResult,
  ContractsWriteValue,
} from '@/common/types/storage/projects/contracts/contracts';
import type { SeenWriteFailure } from '@/common/types/features/editor/session-contracts/session-contracts';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { contractsFileOf } from '@/storage/projects';

export function fileOf(context: SessionContractsContext, project: Project): string {
  const entry = project.manifest.schemas.find((candidate) => candidate.id === context.schemaId);

  return contractsFileOf(entry?.file ?? '');
}

export function pathOf(context: SessionContractsContext, project: Project): string {
  return context.storage.join(project.dir, fileOf(context, project));
}

/**
 * The queue hands back a plain `ProjectResult`: what the write knows beyond the error is kept in
 * `seen`. `write` takes `context.base` when its turn comes, and what it learnt is left there.
 */
export function queueContractsWrite<Value extends ContractsWriteValue>(
  context: SessionContractsContext,
  seen: SeenWriteFailure,
  write: (current: Project) => Promise<ContractsWriteResult<Value>>,
): Promise<ProjectResult<Value>> {
  return context.queue.change(
    async (current) => {
      const outcome = await write(current);

      // Still in the queue: the next write in it starts from here
      if (outcome.base) {
        context.base = outcome.base;
      }

      if (!outcome.ok) {
        seen.failure = outcome;
      }

      return outcome;
    },
    (value) => value.project,
  );
}
