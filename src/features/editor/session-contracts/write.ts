import type {
  ContractsPartWrite,
  SeenWriteFailure,
  SessionContractsParts,
} from '@/common/types/features/editor/session-contracts/session-contracts';
import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts/session-contracts-context';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  ContractsBase,
  ContractsWriteFailure,
} from '@/common/types/storage/projects/contracts/contracts';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { CONTRACTS_FILE_KEYS } from '@/model/contracts/light';
import { saveContracts } from '@/storage/projects';
import { keepForLater, tellAside } from './aside';
import { oursAt, queueContractsWrite, watchOptionsOf } from './on-disk';
import { ContractsWriteError } from './write-error';

export async function writeContractsPart(
  context: SessionContractsContext,
  { doc, isUntouched, isKept }: ContractsPartWrite,
): ReturnType<SessionContractsParts['write']> {
  const { storage, queue, schemaId } = context;

  if ((isUntouched || isKept) && isEmptyDocument(doc)) {
    return;
  }

  if (isUntouched) {
    context.base = { kind: CONTRACTS_OWNERSHIP.unsure, isUntouched };
  }

  // Of this call only: left in `base`, `shouldKeep` would keep a later edit off the disk
  const from: ContractsBase = isKept
    ? { kind: CONTRACTS_OWNERSHIP.unsure, shouldKeep: isKept }
    : context.base;
  const seen: SeenWriteFailure = {};
  const result = await queueContractsWrite(context, seen, (current) =>
    saveContracts(
      { adapter: storage, project: current },
      { schemaId, doc, base: from },
      {
        reuseAside: context.pendingAside?.path,
        ...watchOptionsOf(context),
      },
    ),
  );

  if (!result.ok) {
    noteFailedWrite(context, result.error, seen.failure);

    // The writer reads the mark: the contracts are on disk, the next cycle repeats the stamp
    throw new ContractsWriteError(result.error, seen.failure);
  }

  context.base = oursAt(context, queue.project());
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
  error: ProjectError,
  failure: ContractsWriteFailure | undefined,
): void {
  // Written, only the stamp in `project.json` failed: the file is ours and a repeat must not copy
  // it. The copy made earlier is told now, the repeat makes none.
  if (failure?.isWritten) {
    context.base = failure.isRepeated
      ? { kind: CONTRACTS_OWNERSHIP.unsure }
      : oursAt(context, context.queue.project());
    tellAside(context, failure);

    return;
  }

  reviseBaseAfterRefusal(context, error, failure?.isRepeated);
  keepForLater(context, failure);
}

function reviseBaseAfterRefusal(
  context: SessionContractsContext,
  error: ProjectError,
  isRepeated: true | undefined,
): void {
  // Another writer had a hand in the files (another owner of the schema file, its contracts path
  // given away, or a repeat refused): read before every write until one passes.
  const { code } = error;
  const isFileForeign =
    code === PROJECT_ERROR.schemaMismatch || code === PROJECT_ERROR.contractsPathConflict;

  if ((isFileForeign || isRepeated) && context.base.kind !== CONTRACTS_OWNERSHIP.unsure) {
    context.base = { kind: CONTRACTS_OWNERSHIP.unsure };
  }

  // This very call saw the edges for the first time: the next write reads too
  if (context.base.kind === CONTRACTS_OWNERSHIP.ours && context.watched !== null) {
    context.base = oursAt(context, context.queue.project());
  }
}
