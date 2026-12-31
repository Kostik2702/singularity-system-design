import type {
  SchemaWriteOptions,
  WriteCycle,
  WriteStartOptions,
  WriterContext,
} from '@/common/types/editor/persistence-writer';
import { SAVE_SIGN } from '@/common/constants/editor/save-sign';
import { markContractsUnsaved, writeContracts } from './write-contracts';
import { writeSchema } from './write-schema';
import { isAnyUnsaved, isContractsUnsaved, isSchemaUnsaved, hasSign } from './writer-checks';

export function startCycle(
  context: WriterContext,
  afterWrite: (ok: boolean) => void,
  options?: WriteStartOptions,
): void {
  // An earlier refusal of the sheet counts only if it is still unsaved as the cycle begins
  if (!isSchemaUnsaved(context)) {
    context.sheetFailure = null;
  }

  const cycle: WriteCycle = {
    afterWrite,
    isContractsOnly: options?.isContractsOnly,
    failures: [],
    hasTriedSchema: false,
    isSchemaGone: false,
  };

  context.inFlight = runCycle(context, cycle);
}

// Not `async`: the promise of the chosen run is `inFlight` itself, with no turn of the queue added
function runCycle(context: WriterContext, cycle: WriteCycle): Promise<boolean> {
  if (cycle.isContractsOnly) {
    return runContractsAlone(context, cycle);
  }

  if (isLinkedUnsaved(context) && isContractsUnsaved(context) && !isOnlyRefusedContracts(context)) {
    return runLinked(context, cycle);
  }

  return runUnlinked(context, cycle);
}

async function runContractsAlone(context: WriterContext, cycle: WriteCycle): Promise<boolean> {
  // After `inFlight` is set: the mark changes the store, and that must read as a write under way
  await null;
  markContractsUnsaved(context, context.store.getState().linkedMark?.());
  recordFailure(context, cycle, await writeContracts(context));

  return finishCycle(context, cycle);
}

// A linked step (a reversal) changed both parts: the schema goes only after the contracts of it are
// on disk
async function runLinked(context: WriterContext, cycle: WriteCycle): Promise<boolean> {
  await tryContracts(context, cycle);

  // A contracts edit during the write leaves the disk stale: the next cycle writes the contracts
  // again, then the schema
  if (canSchemaFollow(context, cycle)) {
    const isSchemaWritten = await trySchema(context, cycle);

    // The record came back with it: the contracts go beside it once more
    if (isSchemaWritten && hasUnsavedBroughtContracts(context)) {
      await tryContracts(context, cycle);
    }
  }

  return finishCycle(context, cycle);
}

async function runUnlinked(context: WriterContext, cycle: WriteCycle): Promise<boolean> {
  // `start` is called when something is unsaved; a caller that insists on a clean store gets the
  // schema written
  if (isSchemaUnsaved(context) || !isContractsUnsaved(context)) {
    await trySchema(context, cycle);
  }

  // Decided after the schema write: contracts edited during it go in the same cycle, unless a
  // linked step appeared meanwhile: the next cycle writes the contracts first
  if (canContractsFollow(context, cycle)) {
    await tryContracts(context, cycle);
  }

  // The contracts were written beside a schema that has no record: it goes in this cycle
  if (isSchemaOwed(context, cycle)) {
    const isSchemaWritten = await trySchema(context, cycle);

    if (isSchemaWritten && hasUnsavedBroughtContracts(context)) {
      await tryContracts(context, cycle);
    }
  }

  return finishCycle(context, cycle);
}

function recordFailure(context: WriterContext, cycle: WriteCycle, failure: Error | null): void {
  if (failure === null) {
    return;
  }

  cycle.failures.push(failure);
  context.lastError = failure;
}

async function trySchema(
  context: WriterContext,
  cycle: WriteCycle,
  options?: SchemaWriteOptions,
): Promise<boolean> {
  context.hasBroughtContracts = false;
  const failure = await writeSchema(context, options);

  cycle.hasTriedSchema = true;
  cycle.isSchemaGone = hasSign(failure, SAVE_SIGN.isSchemaLost);
  recordFailure(context, cycle, failure);
  context.sheetFailure = failure;

  return failure === null;
}

/** Makes one pass "schema, then contracts" when the contracts are refused for a lost schema. */
async function tryContracts(context: WriterContext, cycle: WriteCycle): Promise<void> {
  const failure = await writeContracts(context);

  // The refusal of the pass is not an error of the cycle: what follows it answers
  if (!shouldRunAnotherPass(context, cycle, failure)) {
    recordFailure(context, cycle, failure);

    return;
  }

  const isSchemaWritten = await trySchema(context, cycle, { isLossFound: true });

  if (isSchemaWritten && isContractsUnsaved(context)) {
    recordFailure(context, cycle, await writeContracts(context));
  }
}

function finishCycle(context: WriterContext, cycle: WriteCycle): boolean {
  context.inFlight = null;
  const ok = cycle.failures.length === 0;

  // That save is over, also when no write of the contracts ran (they are not loaded)
  if (ok && !isAnyUnsaved(context)) {
    context.demanded = null;
  }

  // The contracts alone say nothing of a refused sheet: its reason stays while it is unsaved
  if (ok && !shouldKeepSheetError(context, cycle)) {
    context.lastError = null;
    context.sheetFailure = null;
  }

  const { afterWrite } = cycle;

  afterWrite(ok);

  return ok;
}

function isLinkedUnsaved(context: WriterContext): boolean {
  return context.store.getState().hasUnsavedLink === true;
}

// Refused contracts with nothing of their own to write do not keep the sheet from the disk, also
// beside a half of a reversal
function isOnlyRefusedContracts(context: WriterContext): boolean {
  const { hasUnsavedContracts } = context.store.getState();

  return context.isContractsRefused && !context.hasLaggingContracts && !hasUnsavedContracts;
}

function canSchemaFollow(context: WriterContext, cycle: WriteCycle): boolean {
  return (
    isSchemaUntriedWithoutFailure(cycle) && !context.hasStaleContracts && isSchemaUnsaved(context)
  );
}

function canContractsFollow(context: WriterContext, cycle: WriteCycle): boolean {
  return !cycle.isSchemaGone && isContractsUnsaved(context) && !isLinkedUnsaved(context);
}

function isSchemaOwed(context: WriterContext, cycle: WriteCycle): boolean {
  return isSchemaUntriedWithoutFailure(cycle) && context.hasStaleSchema;
}

function isSchemaUntriedWithoutFailure(cycle: WriteCycle): boolean {
  return !cycle.hasTriedSchema && cycle.failures.length === 0;
}

function hasUnsavedBroughtContracts(context: WriterContext): boolean {
  return context.hasBroughtContracts && isContractsUnsaved(context);
}

function shouldRunAnotherPass(
  context: WriterContext,
  cycle: WriteCycle,
  failure: Error | null,
): boolean {
  return hasSign(failure, SAVE_SIGN.isSchemaLost) && !cycle.hasTriedSchema && isAnyUnsaved(context);
}

function shouldKeepSheetError(context: WriterContext, cycle: WriteCycle): boolean {
  return (
    cycle.isContractsOnly === true && context.sheetFailure !== null && isSchemaUnsaved(context)
  );
}
