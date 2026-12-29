import type {
  SchemaWriteOptions,
  WriteCycle,
  WriteStartOptions,
  WriterContext,
} from '../../common/types/editor/persistence-writer';
import { SAVE_SIGN } from '../../common/constants/editor/save-sign';
import { markContractsUnsaved, writeContracts } from './write-contracts';
import { writeSchema } from './write-schema';
import { isAnyUnsaved, isContractsUnsaved, isSchemaUnsaved, says } from './writer-checks';

/** `Writer.start`: one cycle, `inFlight` until it ends. */
export function startCycle(
  context: WriterContext,
  afterWrite: (ok: boolean) => void,
  options?: WriteStartOptions,
): void {
  // an earlier refusal of the sheet counts only if it is still unsaved as the cycle begins
  if (!isSchemaUnsaved(context)) {
    context.sheetFailure = null;
  }

  const cycle: WriteCycle = {
    afterWrite,
    isContractsOnly: options?.isContractsOnly,
    failures: [],
    schemaTried: false,
    schemaGone: false,
  };

  context.inFlight = runCycle(context, cycle);
}

// not `async`: the promise of the chosen run is `inFlight` itself, with no turn of the queue added
function runCycle(context: WriterContext, cycle: WriteCycle): Promise<boolean> {
  if (cycle.isContractsOnly) {
    return runContractsAlone(context, cycle);
  }

  if (isLinkedUnsaved(context) && isContractsUnsaved(context)) {
    return runLinked(context, cycle);
  }

  return runUnlinked(context, cycle);
}

async function runContractsAlone(context: WriterContext, cycle: WriteCycle): Promise<boolean> {
  // after `inFlight` is set: the mark changes the store, and that must read as a write under way
  await null;
  markContractsUnsaved(context, context.store.getState().linkedMark?.());
  recordFailure(context, cycle, await writeContracts(context));

  return finishCycle(context, cycle);
}

// a linked step (a reversal) changed both parts: the schema goes only after the contracts of it are on disk
async function runLinked(context: WriterContext, cycle: WriteCycle): Promise<boolean> {
  await tryContracts(context, cycle);

  // a contracts edit during the write leaves the disk stale: the next cycle writes the contracts again, then the schema
  if (maySchemaFollow(context, cycle)) {
    const isSchemaWritten = await trySchema(context, cycle);

    // the record came back with it: the contracts go beside it once more
    if (isSchemaWritten && areBroughtContractsUnsaved(context)) {
      await tryContracts(context, cycle);
    }
  }

  return finishCycle(context, cycle);
}

async function runUnlinked(context: WriterContext, cycle: WriteCycle): Promise<boolean> {
  // `start` is called when something is unsaved; a caller that insists on a clean store gets the schema written
  if (isSchemaUnsaved(context) || !isContractsUnsaved(context)) {
    await trySchema(context, cycle);
  }

  // decided after the schema write: contracts edited during it go in the same cycle, unless a linked step appeared
  // during it: that cycle began without it, and the next one writes the contracts first
  if (mayContractsFollow(context, cycle)) {
    await tryContracts(context, cycle);
  }

  // G-26: the contracts were written beside a schema that has no record: it goes in this cycle
  if (isSchemaOwed(context, cycle)) {
    const isSchemaWritten = await trySchema(context, cycle);

    if (isSchemaWritten && areBroughtContractsUnsaved(context)) {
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
  context.brought = false;
  const failure = await writeSchema(context, options);

  cycle.schemaTried = true;
  cycle.schemaGone = says(failure, SAVE_SIGN.schemaLost);
  recordFailure(context, cycle, failure);
  context.sheetFailure = failure;

  return failure === null;
}

/** The contracts, and the one pass "schema, then contracts" that their refusal for a lost schema asks for. */
async function tryContracts(context: WriterContext, cycle: WriteCycle): Promise<void> {
  const failure = await writeContracts(context);

  // the refusal of the pass is not an error of the cycle: what follows it answers
  if (!asksForPass(context, cycle, failure)) {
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

  // that save is over, also when no write of the contracts ran (they are not loaded)
  if (ok && !isAnyUnsaved(context)) {
    context.demanded = null;
  }

  // the contracts alone say nothing of a refused sheet: its reason stays while it is unsaved (FR-6)
  if (ok && !keepsSheetError(context, cycle)) {
    context.lastError = null;
    context.sheetFailure = null;
  }

  const { afterWrite } = cycle;

  afterWrite(ok);

  return ok;
}

function isLinkedUnsaved(context: WriterContext): boolean {
  return context.store.getState().linkedUnsaved === true;
}

function maySchemaFollow(context: WriterContext, cycle: WriteCycle): boolean {
  return (
    isSchemaUntriedWithoutFailure(cycle) && !context.staleContracts && isSchemaUnsaved(context)
  );
}

function mayContractsFollow(context: WriterContext, cycle: WriteCycle): boolean {
  return !cycle.schemaGone && isContractsUnsaved(context) && !isLinkedUnsaved(context);
}

function isSchemaOwed(context: WriterContext, cycle: WriteCycle): boolean {
  return isSchemaUntriedWithoutFailure(cycle) && context.staleSchema;
}

function isSchemaUntriedWithoutFailure(cycle: WriteCycle): boolean {
  return !cycle.schemaTried && cycle.failures.length === 0;
}

/** The write of the schema asked for the contracts to go beside it, and they are still unsaved. */
function areBroughtContractsUnsaved(context: WriterContext): boolean {
  return context.brought && isContractsUnsaved(context);
}

function asksForPass(context: WriterContext, cycle: WriteCycle, failure: Error | null): boolean {
  return says(failure, SAVE_SIGN.schemaLost) && !cycle.schemaTried && isAnyUnsaved(context);
}

function keepsSheetError(context: WriterContext, cycle: WriteCycle): boolean {
  return (
    cycle.isContractsOnly === true && context.sheetFailure !== null && isSchemaUnsaved(context)
  );
}
