import type { PersistableState } from '@/common/types/editor/persistable-store';
import type { ContractsWrite, WriterContext } from '@/common/types/editor/persistence-writer';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { SAVE_SIGN } from '@/common/constants/editor/save-sign';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { asError, isContractsUnsaved, isUnedited, says } from './writer-checks';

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

  context.contractsWriting = true;

  try {
    answer = await callSaveContracts(context, write);
  } catch (error) {
    return noteContractsFailure(context, error, write);
  } finally {
    context.contractsWriting = false;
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
  const rev = before.contractsRev;
  const epoch = before.schemaEpoch;
  const mark = before.linkedMark?.();
  const bare = isUnedited(context, before);
  const keep = bare && context.demanded?.sheetKept === true;

  if (context.held && !before.contractsDirty) {
    context.untouchedRev = rev;
  }

  const untouched = context.untouchedRev === rev;

  return { doc, rev, epoch, mark, bare, keep, untouched };
}

async function callSaveContracts(context: WriterContext, write: ContractsWrite): Promise<unknown> {
  const { saveContracts } = context;

  if (write.keep) {
    return saveContracts(write.doc, UNTOUCHED_NOT_PASSED, write.keep);
  }

  return write.untouched ? saveContracts(write.doc, write.untouched) : saveContracts(write.doc);
}

function noteContractsFailure(
  context: WriterContext,
  error: unknown,
  { mark, epoch, bare }: ContractsWrite,
): Error {
  // Only the stamp failed: the part stays unsaved for the next cycle, but the store must know what
  // the disk holds (reversal steps) and write it back. Not for a schema replaced meanwhile.
  if (says(error, SAVE_SIGN.contractsWritten) && mark !== undefined) {
    markContractsAfterFailure(context, epoch, mark);
  }

  if (!bare && says(error, SAVE_SIGN.contractsWritten)) {
    context.demanded = null;
  }

  // the sheet is unsaved also when the edit that found the loss is undone
  if (says(error, SAVE_SIGN.schemaLost) && context.store.getState().schemaEpoch === epoch) {
    context.owed = true;
    context.staleSchema = true;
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
  context.untouchedRev = null;
  context.held = false;
  const after = context.store.getState();

  // Written beside a schema that has no record. Set before anything is marked: nothing may look
  // saved in between.
  if (says(answer, SAVE_SIGN.schemaLost) && after.schemaEpoch === write.epoch) {
    context.staleSchema = true;
  }

  // the document left `ready` during the write: nothing of it is unsaved any more
  const loaded = after.contracts.kind === CONTRACTS_PHASE.ready;

  context.staleContracts = loaded && after.contractsRev !== write.rev;

  if (loaded) {
    markContractsAfterSuccess(after, write);
  }

  if (!write.bare) {
    context.demanded = null;
  }
}

function markContractsAfterSuccess(after: PersistableState, { rev, mark }: ContractsWrite): void {
  if (after.contractsRev === rev) {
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

  context.brought = true;

  if (!isContractsUnsaved(context)) {
    context.untouchedRev = state.contractsRev;
  }

  // held ones are unsaved already, and `recordFailed` would make them read as edited after an undo
  if (mark !== undefined) {
    state.markLinkedWritten?.(DOC_PART.contracts, mark, !context.held);
  }
}
