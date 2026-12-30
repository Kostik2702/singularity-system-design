import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  ContractsBase,
  ContractsSaveResult,
  ContractsWriteOptions,
  MoveTrail,
  UnrecordedWritePlace,
} from '@/common/types/storage/contracts';
import type { ContractsSaveRun, ContractsSaving } from '@/common/types/storage/contracts-write';
import type { MovedFileRefusal } from '@/common/types/storage/manifest';
import type { Project } from '@/common/types/storage/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { placeOf, placeWithDiskEntries } from './contracts-place';
import { writeDoc, writeOverLying } from './contracts-save-steps';
import { stillHolds } from './contracts-sweep';
import { notWritten, writeContracts } from './contracts-write';

/**
 * Writes the contracts file, then stamps `project.json`, in the project's write queue. A newer
 * version is never replaced, and only a file of this schema the window worked with goes without a
 * copy. See docs/code/storage.md
 */
export function saveContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  doc: ContractsFile,
  base: ContractsBase,
  options?: ContractsWriteOptions,
): Promise<ContractsSaveResult> {
  const saving: ContractsSaving = {
    adapter,
    project,
    schemaId,
    doc,
    base,
    options,
    hasRun: false,
    reuseAside: options?.reuseAside,
  };

  // a file that cannot be read counts as written here (a mark too many costs one write), not by "Start over"
  return writeContracts(saving, stillHolds, (onMoved, trail) =>
    runContractsSave(saving, onMoved, trail),
  );
}

async function runContractsSave(
  saving: ContractsSaving,
  onMoved: MovedFileRefusal,
  trail: MoveTrail,
): Promise<ContractsSaveResult> {
  const { adapter, project, schemaId, doc, base } = saving;
  const isRepeatRun = saving.hasRun;

  saving.hasRun = true;
  const inMemory = placeOf(adapter, project, schemaId);

  if (!inMemory.ok) {
    return notWritten(inMemory.error);
  }

  // another schema's document under this schema's path would replace its contracts
  if (doc.schemaId !== schemaId) {
    return notWritten({
      code: PROJECT_ERROR.schemaMismatch,
      path: inMemory.value.path,
      schemaId: doc.schemaId,
    });
  }

  const query = { adapter, project, schemaId, isBesideOwn: true };
  const place = await placeWithDiskEntries(query, inMemory.value);

  if (!place.ok) {
    return notWritten(place.error);
  }

  const isInDoubt = isDoubted(base, place.value, isRepeatRun);
  const run: ContractsSaveRun = { place: place.value, onMoved, trail, isInDoubt };

  return base.kind !== CONTRACTS_OWNERSHIP.ours || isInDoubt
    ? writeOverLying(saving, run)
    : writeDoc(saving, run, { aside: null });
}

// what lies there is not taken for what this window knows: moved, refused before, a repeat, or a
// schema whose file is gone
function isDoubted(
  base: ContractsBase,
  place: UnrecordedWritePlace,
  isRepeatRun: boolean,
): boolean {
  // the contracts were read from, or written to, another file than the one this write goes to
  const isMoved =
    base.kind === CONTRACTS_OWNERSHIP.ours && base.file !== undefined && base.file !== place.file;

  if (isMoved || isRepeatRun) {
    return true;
  }

  return place.isUnrecorded === true || base.kind === CONTRACTS_OWNERSHIP.unsure;
}
