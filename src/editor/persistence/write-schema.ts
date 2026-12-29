import type { PersistableState } from '../../common/types/editor/persistable-store';
import type { SchemaWrite, WriterContext } from '../../common/types/editor/persistence-writer';
import { SAVE_SIGN } from '../../common/constants/editor/save-sign';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { markContractsUnsaved } from './write-contracts';
import { asError, isUnedited, says } from './writer-checks';

/** Writes the schema; the part is saved when its revision did not change during the write (К-08). */
export async function writeSchema(context: WriterContext, found?: boolean): Promise<Error | null> {
  const write = prepareSchemaWrite(context, found);
  let answer: unknown;

  try {
    // the wrapper turns a synchronous throw of `saveSchema` into a rejection
    answer = await callSaveSchema(context, write);
  } catch (error) {
    return noteSchemaFailure(context, error, write);
  }

  noteSchemaSuccess(context, answer, write);

  return null;
}

function prepareSchemaWrite(context: WriterContext, found?: boolean): SchemaWrite {
  const before = context.store.getState();
  const snapshot = before.schema;
  // a write started for the old schema must not make the loaded one look unsaved
  const { schemaEpoch: epoch, schemaRev: rev } = before;
  const mark = before.linkedMark?.();

  // nothing is edited any more: what is owed only adds what the disk lacks, as after `demand` (G-53)
  if (context.owed && hasNoEdits(before) && !isUnedited(context, before)) {
    context.demanded = { schema: rev, contracts: before.contractsRev };
  }

  const onlyGone = isUnedited(context, before);
  const adds = onlyGone || isRepeatOfOwed(context, before, found);

  return { snapshot, epoch, rev, mark, onlyGone, adds };
}

function hasNoEdits(state: PersistableState): boolean {
  return !state.schemaDirty && !state.contractsDirty;
}

// a repeat of what is owed never changes a sheet nobody edited, whatever the contracts hold (G-13); the pass of
// the cycle that found the loss writes it as usual
function isRepeatOfOwed(
  context: WriterContext,
  before: PersistableState,
  found?: boolean,
): boolean {
  return context.owed && !found && !before.schemaDirty;
}

async function callSaveSchema(context: WriterContext, write: SchemaWrite): Promise<unknown> {
  const { saveSchema } = context;

  return write.adds ? saveSchema(write.snapshot, true) : saveSchema(write.snapshot);
}

function noteSchemaFailure(context: WriterContext, error: unknown, write: SchemaWrite): Error {
  // as for the contracts (`write-contracts.ts`): the part stays unsaved, also after an undo, and the next cycle writes it
  const now = context.store.getState();

  noteDemandAfterFailure(context, error, write.onlyGone);

  if (says(error, SAVE_SIGN.schemaWritten) && now.schemaEpoch === write.epoch) {
    markSchemaAfterFailure(context, error, now, write.mark);
  }

  return asError(error);
}

function noteDemandAfterFailure(context: WriterContext, error: unknown, onlyGone: boolean): void {
  if (!onlyGone && says(error, SAVE_SIGN.schemaWritten)) {
    context.demanded = null;
  } else if (
    context.demanded &&
    (says(error, SAVE_SIGN.sheetKept) || says(error, SAVE_SIGN.schemaWritten))
  ) {
    context.demanded.sheetKept = says(error, SAVE_SIGN.sheetKept);
  }
}

/** The file of the schema is on disk and only the stamp failed. */
function markSchemaAfterFailure(
  context: WriterContext,
  error: unknown,
  now: PersistableState,
  mark: ReadonlySet<number> | undefined,
): void {
  // `project.json` names another file: which steps of a reversal that one holds is not known, so they stay as
  // they were, and only the part is marked unsaved. Else the written file is the named one
  if (says(error, SAVE_SIGN.schemaMoved)) {
    context.staleSchema = true;
  } else if (mark !== undefined) {
    now.markLinkedWritten?.(DOC_PART.schema, mark, true);

    if (says(error, SAVE_SIGN.schemaLost)) {
      markContractsUnsaved(context, mark);
    }
  }
}

function noteSchemaSuccess(context: WriterContext, answer: unknown, write: SchemaWrite): void {
  context.owed = false;
  noteDemandAfterSuccess(context, answer, write.onlyGone);

  const after = context.store.getState();
  const sameEpoch = after.schemaEpoch === write.epoch;

  context.staleSchema = sameEpoch && after.schemaRev !== write.rev;

  if (sameEpoch) {
    markSchemaAfterSuccess(after, write);
  }

  // with nothing edited the contracts file may be missing although the schema was found: it is looked for
  if (sameEpoch && (write.onlyGone || says(answer, SAVE_SIGN.schemaReturned))) {
    markContractsUnsaved(context, write.mark);
  }
}

function noteDemandAfterSuccess(context: WriterContext, answer: unknown, onlyGone: boolean): void {
  if (!onlyGone) {
    context.demanded = null;
  } else if (context.demanded) {
    context.demanded.sheetKept = says(answer, SAVE_SIGN.sheetKept);
  }
}

function markSchemaAfterSuccess(after: PersistableState, { rev, mark }: SchemaWrite): void {
  if (after.schemaRev === rev) {
    after.markSaved(DOC_PART.schema);
  } else if (mark !== undefined) {
    after.markLinkedWritten?.(DOC_PART.schema, mark);
  }
}
