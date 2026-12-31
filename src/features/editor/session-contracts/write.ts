import type {
  ContractsPartWrite,
  SeenWriteFailure,
  SessionContractsParts,
} from '@/common/types/features/editor/session-contracts/session-contracts';
import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts/session-contracts-context';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractsWriteFailure } from '@/common/types/storage/projects/contracts/contracts';
import { CONTRACTS_FILE_KEYS } from '@/model/contracts/light';
import { saveContracts } from '@/storage/projects';
import { keepForLater, tellAside } from './aside';
import { queueContractsWrite } from './on-disk';
import { ContractsWriteError } from './write-error';

export async function writeContractsPart(
  context: SessionContractsContext,
  { doc, isUntouched, isKept }: ContractsPartWrite,
): ReturnType<SessionContractsParts['write']> {
  const { storage, schemaId } = context;

  if ((isUntouched || isKept) && isEmptyDocument(doc)) {
    return;
  }

  const seen: SeenWriteFailure = {};
  const result = await queueContractsWrite(context, seen, (current) =>
    saveContracts(
      { adapter: storage, project: current },
      // `base` is read here, in the queue: a write ahead of this one has set it by now
      { schemaId, doc, base: context.base, isUntouched, shouldKeep: isKept },
      {
        reuseAside: context.pendingAside?.path,
        known: context.store.getState().knownEdges(),
      },
    ),
  );

  if (!result.ok) {
    noteFailedWrite(context, seen.failure);

    // The writer reads the mark: the contracts are on disk, the next cycle repeats the stamp
    throw new ContractsWriteError(result.error, seen.failure);
  }

  tellAside(context, result.value);

  if (result.isLost) {
    return { isSchemaLost: true };
  }
}

/**
 * Such a document is not worth a file of its own. A key this format does not know counts as
 * content.
 */
function isEmptyDocument(doc: ContractsFile): boolean {
  return (
    Object.values(doc.edges).every((list) => list.length === 0) &&
    Object.keys(doc).every((key) => (CONTRACTS_FILE_KEYS as readonly string[]).includes(key))
  );
}

function noteFailedWrite(
  context: SessionContractsContext,
  failure: ContractsWriteFailure | undefined,
): void {
  // Written, only the stamp in `project.json` failed: the copy made earlier is told now, the repeat
  // makes none
  if (failure?.isWritten) {
    tellAside(context, failure);

    return;
  }

  keepForLater(context, failure);
}
