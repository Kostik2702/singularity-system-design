import type { PersistableState } from '@/common/types/editor/persistable-store';
import type { ContractsWrite, WriterContext } from '@/common/types/editor/persistence-writer';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { SAVE_SIGN } from '@/common/constants/editor/save-sign';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { asError, isContractsUnsaved, isUnedited, hasSign } from './writer-checks';

const UNTOUCHED_NOT_PASSED = undefined;
/** The file is on disk, its record is not. */
const IS_RECORD_FAILED = true;

/** The same revision rule as for the schema. */
export async function writeContracts(context: WriterContext): Promise<Error | null> {
  const write = prepareContractsWrite(context);

  if (write === null) {
    return null;
  }

  let answer: unknown;

  context.isWritingContracts = true;

  try {
    answer = await callSaveContracts(context, write);
  } catch (error) {
    return noteContractsFailure(context, error, write);
  } finally {
    context.isWritingContracts = false;
  }

  noteContractsSuccess(context, answer, write);

  return null;
}

function prepareContractsWrite(context: WriterContext): ContractsWrite | null {
  const before = context.store.getState();

  if (before.contracts.kind !== CONTRACTS_PHASE.ready) {
    return null;
  }

  const doc = before.contracts.doc;
  const revision = before.contractsRevision;
  const epoch = before.schemaEpoch;
  const mark = before.linkedMark?.();
  const isUneditedSinceDemand = isUnedited(context, before);
  const shouldKeep = isUneditedSinceDemand && context.demanded?.isSheetKept === true;

  if (context.isHeld && !before.hasUnsavedContracts) {
    context.untouchedRevision = revision;
  }

  const isUntouched = context.untouchedRevision === revision;

  return { doc, revision, epoch, mark, isUneditedSinceDemand, shouldKeep, isUntouched };
}

async function callSaveContracts(context: WriterContext, write: ContractsWrite): Promise<unknown> {
  const { saveContracts } = context;

  if (write.shouldKeep) {
    return saveContracts(write.doc, UNTOUCHED_NOT_PASSED, write.shouldKeep);
  }

  return write.isUntouched ? saveContracts(write.doc, write.isUntouched) : saveContracts(write.doc);
}

function noteContractsFailure(
  context: WriterContext,
  error: unknown,
  { mark, epoch, isUneditedSinceDemand }: ContractsWrite,
): Error {
  // Only the stamp failed: the part stays unsaved for the next cycle, but the store must know what
  // the disk holds (reversal steps) and write it back. Not for a schema replaced meanwhile.
  if (hasSign(error, SAVE_SIGN.hasWrittenContracts) && mark !== undefined) {
    markContractsAfterFailure(context, epoch, mark);
  }

  if (!isUneditedSinceDemand && hasSign(error, SAVE_SIGN.hasWrittenContracts)) {
    context.demanded = null;
  }

  // The sheet is unsaved also when the edit that found the loss is undone
  if (hasSign(error, SAVE_SIGN.isSchemaLost) && context.store.getState().schemaEpoch === epoch) {
    context.isSheetOwed = true;
    context.hasStaleSchema = true;
  }

  return asError(error);
}

function markContractsAfterFailure(
  context: WriterContext,
  epoch: number,
  mark: ReadonlySet<number>,
): void {
  const now = context.store.getState();

  if (now.schemaEpoch === epoch && now.contracts.kind === CONTRACTS_PHASE.ready) {
    now.markLinkedWritten?.(DOC_PART.contracts, mark, IS_RECORD_FAILED);
  }
}

function noteContractsSuccess(
  context: WriterContext,
  answer: unknown,
  write: ContractsWrite,
): void {
  context.untouchedRevision = null;
  context.isHeld = false;
  const after = context.store.getState();

  // Written beside a schema that has no record. Set before anything is marked: nothing may look
  // saved in between.
  if (hasSign(answer, SAVE_SIGN.isSchemaLost) && after.schemaEpoch === write.epoch) {
    context.hasStaleSchema = true;
  }

  // The document left `ready` during the write: nothing of it is unsaved any more
  const isLoaded = after.contracts.kind === CONTRACTS_PHASE.ready;

  context.hasStaleContracts = isLoaded && after.contractsRevision !== write.revision;

  if (isLoaded) {
    markContractsAfterSuccess(after, write);
  }

  if (!write.isUneditedSinceDemand) {
    context.demanded = null;
  }
}

function markContractsAfterSuccess(
  after: PersistableState,
  { revision, mark }: ContractsWrite,
): void {
  if (after.contractsRevision === revision) {
    after.markSaved(DOC_PART.contracts);
  } else if (mark !== undefined) {
    after.markLinkedWritten?.(DOC_PART.contracts, mark);
  }
}

/**
 * The record came back or the schema of the file is gone: the contracts in the window are unsaved,
 * edited or not. So they are not a half of a reversal.
 */
export function markContractsUnsaved(
  context: WriterContext,
  mark: ReadonlySet<number> | undefined,
): void {
  const state = context.store.getState();

  if (state.contracts.kind !== CONTRACTS_PHASE.ready) {
    return;
  }

  context.hasBroughtContracts = true;

  if (!isContractsUnsaved(context)) {
    context.untouchedRevision = state.contractsRevision;
  }

  // Held ones are unsaved already, and `hasRecordFailed` would make them read as edited after an undo
  if (mark !== undefined) {
    state.markLinkedWritten?.(DOC_PART.contracts, mark, !context.isHeld);
  }
}
