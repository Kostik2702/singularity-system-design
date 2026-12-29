import type {
  SeenWriteFailure,
  SessionContractsParts,
} from '../../../common/types/features/editor/session-contracts';
import type { SessionContractsContext } from '../../../common/types/features/editor/session-contracts-context';
import type { ContractsFile } from '../../../common/types/model/contracts/contracts-file';
import type { ContractsBase, ContractsWriteFailure } from '../../../common/types/storage/contracts';
import type { ProjectError } from '../../../common/types/storage/project';
import { CONTRACTS_OWNERSHIP } from '../../../common/constants/storage/contracts-ownership';
import { PROJECT_ERROR } from '../../../common/constants/storage/project-error';
import { CONTRACTS_FILE_KEYS } from '../../../model/contracts/light';
import { saveContracts } from '../../../storage/projects';
import { ProjectOpError } from '../screen/errors';
import { keepForLater, tellAside } from './aside';
import { oursAt, queueContractsWrite, watchOptionsOf } from './on-disk';

/** `SessionContractsParts.write`. */
export async function writeContractsPart(
  context: SessionContractsContext,
  doc: ContractsFile,
  untouched?: true,
  keep?: true,
): ReturnType<SessionContractsParts['write']> {
  const { storage, queue, schemaId } = context;

  if ((untouched || keep) && isBlank(doc)) {
    return;
  }

  if (untouched) {
    context.base = { kind: CONTRACTS_OWNERSHIP.unsure, untouched };
  }

  // of this call only: left in `base`, `keep` would keep a later edit off the disk
  const from: ContractsBase = keep ? { kind: CONTRACTS_OWNERSHIP.unsure, keep } : context.base;
  const seen: SeenWriteFailure = {};
  const result = await queueContractsWrite(context, seen, (current) =>
    saveContracts(storage, current, schemaId, doc, from, {
      reuseAside: context.pendingAside?.path,
      ...watchOptionsOf(context),
    }),
  );

  if (!result.ok) {
    noteFailedWrite(context, result.error, seen.failure);

    // the writer reads the mark: the bytes of C are on disk, the stamp is repeated by the next cycle
    throw markedWriteError(result.error, seen.failure);
  }

  context.base = oursAt(context, queue.project());
  tellAside(context, result.value);

  if (result.lost) {
    return { schemaLost: true };
  }
}

/** No contracts in it and no key this format does not know (G-30): such a document is not worth a file of its own. */
function isBlank(doc: ContractsFile): boolean {
  return (
    Object.values(doc.edges).every((list) => list.length === 0) &&
    Object.keys(doc).every((key) => (CONTRACTS_FILE_KEYS as readonly string[]).includes(key))
  );
}

/** What the next write is based on after a failed one, and what becomes of the copy it made. */
function noteFailedWrite(
  context: SessionContractsContext,
  error: ProjectError,
  failure: ContractsWriteFailure | undefined,
): void {
  // C was written and only the stamp in `project.json` failed: the file is ours, a repeat must not copy it,
  // and the copy made before it is told now, because the repeat will not make one
  if (failure?.written) {
    context.base = failure.repeated
      ? { kind: CONTRACTS_OWNERSHIP.unsure }
      : oursAt(context, context.queue.project());
    tellAside(context, failure);

    return;
  }

  reviseBaseAfterRefusal(context, error, failure?.repeated);
  keepForLater(context, failure);
}

/** C was not written: whether the next write reads the file first. */
function reviseBaseAfterRefusal(
  context: SessionContractsContext,
  error: ProjectError,
  repeated: true | undefined,
): void {
  // another writer had a hand in the files: the schema file is another's, its contracts path is given away
  // (G-43), or the refusal is that of a repeat. What lies at the path is read before every write until one passes
  // (G-39). After any other refusal the base stands, no new reads
  const { code } = error;
  const meddled =
    code === PROJECT_ERROR.schemaMismatch || code === PROJECT_ERROR.contractsPathConflict;

  if ((meddled || repeated) && context.base.kind !== CONTRACTS_OWNERSHIP.unsure) {
    context.base = { kind: CONTRACTS_OWNERSHIP.unsure };
  }

  // this very call saw the edges for the first time: the next write reads too
  if (context.base.kind === CONTRACTS_OWNERSHIP.ours && context.watched !== null) {
    context.base = oursAt(context, context.queue.project());
  }
}

function markedWriteError(error: ProjectError, failure: ContractsWriteFailure | undefined): Error {
  return Object.assign(new ProjectOpError(error), {
    contractsWritten: failure?.written === true,
    schemaLost: error.schemaLost === true,
    foreignProject: error.code === PROJECT_ERROR.projectMismatch,
  });
}
