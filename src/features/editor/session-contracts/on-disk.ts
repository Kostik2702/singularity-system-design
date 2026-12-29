import type {
  ContractsWriteWatch,
  SessionContractsContext,
} from '../../../common/types/features/editor/session-contracts-context';
import type {
  ContractsBase,
  ContractsWriteResult,
  ContractsWriteValue,
} from '../../../common/types/storage/contracts';
import type { SeenWriteFailure } from '../../../common/types/features/editor/session-contracts';
import type { Project, ProjectResult } from '../../../common/types/storage/project';
import { CONTRACTS_OWNERSHIP } from '../../../common/constants/storage/contracts-ownership';
import { contractsFileOf } from '../../../storage/projects';

export function fileOf(context: SessionContractsContext, project: Project): string {
  const entry = project.manifest.schemas.find((e) => e.id === context.schemaId);

  return contractsFileOf(entry?.file ?? '');
}

export function pathOf(context: SessionContractsContext, project: Project): string {
  return context.storage.join(project.dir, fileOf(context, project));
}

/** `ours` after a read or a write of C by `project`: with the file, so a write elsewhere reads first. */
export function oursAt(context: SessionContractsContext, project: Project): ContractsBase {
  const { watched } = context;

  return watched === null
    ? { kind: CONTRACTS_OWNERSHIP.ours, file: fileOf(context, project) }
    : { kind: CONTRACTS_OWNERSHIP.unsure, seen: watched };
}

/** A text of the file that was read or written; `dropped`: it holds contracts of edges the session never had. */
export function noteFileText(
  context: SessionContractsContext,
  text: string | undefined,
  dropped: boolean,
): void {
  if (!dropped && context.watched === null) {
    return;
  }

  context.watched = { text, dropped };
  // the written text is in pieces (`serializeContractsSliced`): they are put together here, in a task of their own,
  // not in the one of the next read, where a large file adds up to a long task (NFR-21б)
  setTimeout(() => text?.charCodeAt(0));
}

export function watchOptionsOf(context: SessionContractsContext): ContractsWriteWatch {
  return {
    known: context.store.getState().knownEdges(),
    onFile: (text, dropped) => noteFileText(context, text, dropped),
  };
}

/**
 * `write` in its turn of the project queue. The queue hands back a plain `ProjectResult`: what the write knows
 * beyond the error is kept in `seen`.
 */
export function queueContractsWrite<T extends ContractsWriteValue>(
  context: SessionContractsContext,
  seen: SeenWriteFailure,
  write: (current: Project) => Promise<ContractsWriteResult<T>>,
): Promise<ProjectResult<T>> {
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
