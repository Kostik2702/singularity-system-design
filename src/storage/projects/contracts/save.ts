import type {
  ContractsSaveResult,
  ContractsToSave,
  ContractsWriteOptions,
  MoveTrail,
  OwnContractsBase,
  UnrecordedWritePlace,
} from '@/common/types/storage/projects/contracts/contracts';
import type {
  ContractsSaveRun,
  ContractsSaving,
} from '@/common/types/storage/projects/contracts/write';
import type { MovedFileRefusal } from '@/common/types/storage/projects/manifest';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
import { attempt } from '@/storage/projects/result';
import { answerOf } from './answer';
import { textOf } from './judge';
import { placeOf, placeWithDiskEntries } from './place';
import { askMark } from './read';
import { copyDroppedThenWrite, readThenWrite, writeDoc } from './save-steps';
import { stillHolds } from './sweep';
import { notWritten, writeContracts } from './write';

/**
 * Writes the contracts file, then stamps `project.json`, in the project's write queue. A newer
 * version is never replaced, and a content the window does not know is copied first.
 * See docs/code/storage.md
 */
export async function saveContracts(
  { adapter, project }: ProjectInStorage,
  { schemaId, doc, base, isUntouched, shouldKeep }: ContractsToSave,
  options?: ContractsWriteOptions,
): Promise<ContractsSaveResult> {
  const saving: ContractsSaving = {
    adapter,
    project,
    schemaId,
    doc,
    base,
    isUntouched,
    shouldKeep,
    options,
    hasRun: false,
    texts: new Map(),
    copies: [],
    hasCalledWrite: false,
    recognized: undefined,
    written: undefined,
  };

  // A file that cannot be read counts as written here (a mark too many costs one write), not by "Start over"
  const result = await writeContracts(saving, stillHolds, (onMoved, trail) =>
    runContractsSave(saving, onMoved, trail),
  );

  return answerOf(saving, result);
}

async function runContractsSave(
  saving: ContractsSaving,
  onMoved: MovedFileRefusal,
  trail: MoveTrail,
): Promise<ContractsSaveResult> {
  const { adapter, project, schemaId, doc } = saving;
  const isRepeatRun = saving.hasRun;

  saving.hasRun = true;
  saving.written = undefined;
  const inMemory = placeOf(adapter, project, schemaId);

  if (!inMemory.ok) {
    return notWritten(inMemory.error);
  }

  // Another schema's document under this schema's path would replace its contracts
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

  // Before the mark is asked: nothing of a large file is left to make between the answer and the write
  const text = await attempt(place.value.path, () => textOf(saving, doc));

  if (!text.ok) {
    return notWritten(text.error);
  }

  const mark = await askMark(adapter, place.value.path);
  const isInDoubt = isDoubted(saving, place.value, isRepeatRun);
  const run: ContractsSaveRun = {
    place: place.value,
    onMoved,
    trail,
    isInDoubt,
    text: text.value,
  };
  const unchanged = unchangedBase(saving, place.value, mark);

  if (unchanged === null) {
    return readThenWrite(saving, run, { mark, isLast: false });
  }

  return unchanged.hasDropped
    ? copyDroppedThenWrite(saving, run, { mark, isLast: false })
    : writeDoc(saving, run);
}

// What the window knows of this very file when the disk says it is untouched since; null: read first
function unchangedBase(
  { base, isUntouched, shouldKeep }: ContractsSaving,
  place: UnrecordedWritePlace,
  mark: string | null,
): OwnContractsBase | null {
  if (base.kind !== CONTRACTS_OWNERSHIP.ours || isUntouched || shouldKeep) {
    return null;
  }

  const isSameFile = mark !== null && base.mark === mark && base.file === place.file;

  return isSameFile ? base : null;
}

// Another schema's file at the path is refused: this one's was there, or may have been
function isDoubted(
  { base, isUntouched, shouldKeep }: ContractsSaving,
  place: UnrecordedWritePlace,
  isRepeatRun: boolean,
): boolean {
  if (isUntouched || shouldKeep) {
    return true;
  }

  return base.kind === CONTRACTS_OWNERSHIP.ours || isRepeatRun || place.isUnrecorded === true;
}
