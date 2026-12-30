import type {
  ContractsWriteWatch,
  SessionContractsContext,
} from '@/common/types/features/editor/session-contracts/session-contracts-context';
import type {
  ContractsBase,
  ContractsWriteResult,
  ContractsWriteValue,
} from '@/common/types/storage/projects/contracts/contracts';
import type { SeenWriteFailure } from '@/common/types/features/editor/session-contracts/session-contracts';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { contractsFileOf } from '@/storage/projects';

export function fileOf(context: SessionContractsContext, project: Project): string {
  const entry = project.manifest.schemas.find((candidate) => candidate.id === context.schemaId);

  return contractsFileOf(entry?.file ?? '');
}

export function pathOf(context: SessionContractsContext, project: Project): string {
  return context.storage.join(project.dir, fileOf(context, project));
}

/** With the file text, so a write made elsewhere is read first. */
export function oursAt(context: SessionContractsContext, project: Project): ContractsBase {
  const { watched } = context;

  return watched === null
    ? { kind: CONTRACTS_OWNERSHIP.ours, file: fileOf(context, project) }
    : { kind: CONTRACTS_OWNERSHIP.unsure, seen: watched };
}

/** `hasDropped`: the file holds contracts of edges the session never had. */
export function noteFileText(
  context: SessionContractsContext,
  text: string | undefined,
  hasDropped: boolean,
): void {
  if (!hasDropped && context.watched === null) {
    return;
  }

  context.watched = { text, hasDropped };
  // The written text is in pieces (`serializeContractsSliced`): joined here in a task of its own,
  // not in that of the next read, where a large file makes a long task.
  setTimeout(() => text?.charCodeAt(0));
}

export function watchOptionsOf(context: SessionContractsContext): ContractsWriteWatch {
  return {
    known: context.store.getState().knownEdges(),
    onFile: (text, hasDropped) => noteFileText(context, text, hasDropped),
  };
}

/**
 * The queue hands back a plain `ProjectResult`: what the write knows beyond the error is kept in
 * `seen`.
 */
export function queueContractsWrite<Value extends ContractsWriteValue>(
  context: SessionContractsContext,
  seen: SeenWriteFailure,
  write: (current: Project) => Promise<ContractsWriteResult<Value>>,
): Promise<ProjectResult<Value>> {
  return context.queue.change(
    async (current) => {
      const outcome = await write(current);

      if (!outcome.ok) {
        seen.failure = outcome;
      }

      return outcome;
    },
    (value) => value.project,
  );
}
