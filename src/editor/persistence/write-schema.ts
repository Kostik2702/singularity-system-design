import type { PersistableState } from '@/common/types/editor/persistable-store';
import type {
  RefusedSchemaWrite,
  SchemaWrite,
  SchemaWriteOptions,
  WriterContext,
} from '@/common/types/editor/persistence-writer';
import { SAVE_SIGN } from '@/common/constants/editor/save-sign';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { markContractsUnsaved, oweSheet } from './write-contracts';
import { asError, isUnedited, hasSign } from './writer-checks';

/** The file is on disk, its record is not. */
const IS_RECORD_FAILED = true;

/** The part is saved only when its revision did not change during the write. */
export async function writeSchema(
  context: WriterContext,
  options?: SchemaWriteOptions,
): Promise<Error | null> {
  const write = prepareSchemaWrite(context, options);
  let answer: unknown;

  try {
    // The wrapper turns a synchronous throw of `saveSchema` into a rejection
    answer = await callSaveSchema(context, write);
  } catch (error) {
    return noteSchemaFailure(context, error, write);
  }

  noteSchemaSuccess(context, answer, write);

  return null;
}

function prepareSchemaWrite(context: WriterContext, options?: SchemaWriteOptions): SchemaWrite {
  const before = context.store.getState();
  const snapshot = before.schema;
  // A write started for the old schema must not make the loaded one look unsaved
  const { schemaEpoch: epoch, schemaRevision: revision } = before;
  const mark = before.linkedMark?.();

  // Nothing is edited any more: what is owed only adds what the disk lacks, as after `demand`
  if (isAddOnlyDebt(context) && hasNoEdits(before) && !isUnedited(context, before)) {
    context.demanded = { schema: revision, contracts: before.contractsRevision };
  }

  const shouldWriteOnlyMissing = isUnedited(context, before);
  const isAddOnly = shouldWriteOnlyMissing || isRepeatOfOwed(context, before, options);

  return { snapshot, epoch, revision, mark, shouldWriteOnlyMissing, isAddOnly };
}

function hasNoEdits(state: PersistableState): boolean {
  return !state.hasUnsavedSchema && !state.hasUnsavedContracts;
}

// A repeat of what is owed never changes a sheet nobody edited, whatever the contracts hold; the
// pass of the cycle that found the loss writes it as usual
function isRepeatOfOwed(
  context: WriterContext,
  before: PersistableState,
  options?: SchemaWriteOptions,
): boolean {
  return isAddOnlyDebt(context) && !options?.isLossFound && !before.hasUnsavedSchema;
}

// Adding only what is missing would leave on the disk what the window has moved from
function isAddOnlyDebt(context: WriterContext): boolean {
  return context.isSheetOwed && !context.hasLaggingSchema;
}

async function callSaveSchema(context: WriterContext, write: SchemaWrite): Promise<unknown> {
  const { saveSchema } = context;

  return write.isAddOnly ? saveSchema(write.snapshot, write.isAddOnly) : saveSchema(write.snapshot);
}

function noteSchemaFailure(context: WriterContext, error: unknown, write: SchemaWrite): Error {
  // As in `write-contracts.ts`: the part stays unsaved, also after an undo, and the next cycle
  // writes it
  const now = context.store.getState();

  noteDemandAfterFailure(context, error, write.shouldWriteOnlyMissing);

  if (now.schemaEpoch === write.epoch) {
    noteRefusedSheet(context, { error, state: now }, write.mark);
  }

  return asError(error);
}

// After a write of its own the file is no longer the foreign one the refusal may still speak of
function noteRefusedSheet(
  context: WriterContext,
  refused: RefusedSchemaWrite,
  mark: ReadonlySet<number> | undefined,
): void {
  if (isSheetOnDisk(refused.error)) {
    context.isSheetOnlyHere = false;
  } else if (hasSign(refused.error, SAVE_SIGN.isSchemaLost)) {
    // Only the words of the question read this: nothing is owed and no write is added
    context.isSheetOnlyHere = true;
  }

  if (hasSign(refused.error, SAVE_SIGN.isSchemaWritten)) {
    markSchemaAfterFailure(context, refused, mark);
  } else if (hasSign(refused.error, SAVE_SIGN.isForeignSheet)) {
    oweSheet(context);
  }
}

// The refused write wrote the sheet, or found it where it lay
function isSheetOnDisk(error: unknown): boolean {
  return hasSign(error, SAVE_SIGN.isSchemaWritten) || hasSign(error, SAVE_SIGN.isSheetKept);
}

function noteDemandAfterFailure(
  context: WriterContext,
  error: unknown,
  shouldWriteOnlyMissing: boolean,
): void {
  if (!shouldWriteOnlyMissing && hasSign(error, SAVE_SIGN.isSchemaWritten)) {
    context.demanded = null;
  } else if (
    context.demanded &&
    (hasSign(error, SAVE_SIGN.isSheetKept) || hasSign(error, SAVE_SIGN.isSchemaWritten))
  ) {
    context.demanded.isSheetKept = hasSign(error, SAVE_SIGN.isSheetKept);
  }
}

function markSchemaAfterFailure(
  context: WriterContext,
  { error, state }: RefusedSchemaWrite,
  mark: ReadonlySet<number> | undefined,
): void {
  // `project.json` names another file: which reversal steps that one holds is not known, so they
  // stay as they were and only the part is marked unsaved
  if (hasSign(error, SAVE_SIGN.hasSchemaMoved)) {
    context.hasStaleSchema = true;
  } else if (mark !== undefined) {
    state.markLinkedWritten?.(DOC_PART.schema, mark, IS_RECORD_FAILED);

    if (hasSign(error, SAVE_SIGN.isSchemaLost)) {
      markContractsUnsaved(context, mark);
    }
  }
}

function noteSchemaSuccess(context: WriterContext, answer: unknown, write: SchemaWrite): void {
  noteDemandAfterSuccess(context, answer, write.shouldWriteOnlyMissing);

  const after = context.store.getState();
  const isSameEpoch = after.schemaEpoch === write.epoch;
  const isOutrun = isSameEpoch && after.schemaRevision !== write.revision;
  const isSheetKept = hasSign(answer, SAVE_SIGN.isSheetKept);

  context.hasStaleSchema = isOutrun;
  // A file left as it lay says nothing of what the window has moved to: the debt and the lag stay
  context.isSheetOwed = context.isSheetOwed && isSheetKept && isOutrun;
  context.hasLaggingSchema = isOutrun && (context.hasLaggingSchema || !isSheetKept);

  if (isSameEpoch) {
    context.isSheetOnlyHere = false;
    markSchemaAfterSuccess(after, write);
  }

  // With nothing edited the contracts file may be missing although the schema was found: it is
  // looked for
  if (
    isSameEpoch &&
    (write.shouldWriteOnlyMissing || hasSign(answer, SAVE_SIGN.hasSchemaReturned))
  ) {
    markContractsUnsaved(context, write.mark);
  }
}

function noteDemandAfterSuccess(
  context: WriterContext,
  answer: unknown,
  shouldWriteOnlyMissing: boolean,
): void {
  if (!shouldWriteOnlyMissing) {
    context.demanded = null;
  } else if (context.demanded) {
    context.demanded.isSheetKept = hasSign(answer, SAVE_SIGN.isSheetKept);
  }
}

function markSchemaAfterSuccess(after: PersistableState, { revision, mark }: SchemaWrite): void {
  if (after.schemaRevision === revision) {
    after.markSaved(DOC_PART.schema);
  } else if (mark !== undefined) {
    after.markLinkedWritten?.(DOC_PART.schema, mark);
  }
}
