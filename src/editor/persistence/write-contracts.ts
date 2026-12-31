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

  rememberUntouched(context, before);

  const doc = before.contracts.doc;
  const revision = before.contractsRevision;
  const epoch = before.schemaEpoch;
  const mark = before.linkedMark?.();
  const isUneditedSinceDemand = isUnedited(context, before);
  const shouldKeep = isUneditedSinceDemand && isLeftBesideSheet(context);
  // What the disk has over the window is replaced by an ordinary write, also of an empty document
  const isUntouched = !context.hasLaggingContracts && context.untouchedRevision === revision;

  return { doc, revision, epoch, mark, isUneditedSinceDemand, shouldKeep, isUntouched };
}

// Refused or lagging contracts are due themselves, whatever was done with the schema file
function isLeftBesideSheet(context: WriterContext): boolean {
  const isDue = context.isContractsRefused || context.hasLaggingContracts;

  return !isDue && context.demanded?.isSheetKept === true;
}

// Held and refused contracts with no edits go as unedited ones
function rememberUntouched(context: WriterContext, before: PersistableState): void {
  if (isHeldBack(context) && !before.hasUnsavedContracts) {
    context.untouchedRevision = before.contractsRevision;
  }
}

// Unsaved until a write passes, whatever their edits say
function isHeldBack(context: WriterContext): boolean {
  return context.isHeld || context.isContractsRefused;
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

  if (context.store.getState().schemaEpoch === epoch) {
    // Only the stamp failed: the file is on disk
    if (hasSign(error, SAVE_SIGN.hasWrittenContracts)) {
      context.isContractsOnlyHere = false;
    }

    noteUnsavedByRefusal(context, error);
  }

  return asError(error);
}

// The parts stay unsaved also when the edit that was refused is undone
function noteUnsavedByRefusal(context: WriterContext, error: unknown): void {
  if (hasSign(error, SAVE_SIGN.isSchemaLost) || hasSign(error, SAVE_SIGN.isForeignSheet)) {
    oweSheet(context);
  }

  // After a write of their own the file is no longer the foreign one
  if (
    hasSign(error, SAVE_SIGN.hasForeignContracts) &&
    !hasSign(error, SAVE_SIGN.hasWrittenContracts)
  ) {
    markContractsRefused(context);
  }
}

function markContractsRefused(context: WriterContext): void {
  if (context.store.getState().contracts.kind !== CONTRACTS_PHASE.ready) {
    return;
  }

  context.isContractsRefused = true;
  context.hasStaleContracts = true;
  context.isContractsOnlyHere = true;
}

/** The sheet is unsaved until a write of it passes. */
export function oweSheet(context: WriterContext): void {
  context.isSheetOwed = true;
  context.hasStaleSchema = true;
  context.isSheetOnlyHere = true;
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

    // With `shouldKeep` the sheet has just been found on disk, only its record is missing
    if (!write.shouldKeep) {
      context.isSheetOnlyHere = true;
    }
  }

  // The document left `ready` during the write: nothing of it is unsaved any more
  const isLoaded = after.contracts.kind === CONTRACTS_PHASE.ready;

  context.hasStaleContracts = isLoaded && after.contractsRevision !== write.revision;
  context.isContractsRefused = false;
  context.isContractsOnlyHere = false;
  const isOutrun = context.hasStaleContracts && after.schemaEpoch === write.epoch;

  // A file left as it lay beside a kept sheet is no write of this window
  context.hasLaggingContracts = isOutrun && (context.hasLaggingContracts || !write.shouldKeep);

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
  context.isContractsOnlyHere = true;

  if (!isContractsUnsaved(context)) {
    context.untouchedRevision = state.contractsRevision;
  }

  // Held back ones are unsaved already, and `hasRecordFailed` would make them read as edited after an undo
  if (mark !== undefined) {
    state.markLinkedWritten?.(DOC_PART.contracts, mark, !isHeldBack(context));
  }
}
