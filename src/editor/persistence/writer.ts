import type { DocPart } from '@/common/types/editor/doc-part';
import type {
  WriterOptions,
  PartsWriter,
  SaveFailure,
  WriterContext,
} from '@/common/types/editor/persistence-writer';
import { SAVE_SIGN } from '@/common/constants/editor/save-sign';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { startCycle } from './write-cycle';
import { findWindowOnlyPart, isAnyUnsaved, isContractsUnsaved, hasSign } from './writer-checks';

export function createWriter(options: WriterOptions): PartsWriter {
  const context = createWriterContext(options);

  return {
    get inFlight() {
      return context.inFlight;
    },
    get lastError() {
      return context.lastError;
    },
    get hasRefusedContracts() {
      return context.lastError !== null && context.sheetFailure === null;
    },
    get failure() {
      return tellFailure(context);
    },
    get windowOnlyPart() {
      return findWindowOnlyPart(context);
    },
    get isDiskStale() {
      return context.hasStaleSchema || context.hasStaleContracts;
    },
    get hasUnsavedChanges() {
      return isAnyUnsaved(context);
    },
    get hasSettledContracts() {
      return !isContractsUnsaved(context) && !context.isWritingContracts;
    },
    start: (afterWrite, options) => startCycle(context, afterWrite, options),
    demand: () => demandSave(context),
    holdContracts: () => holdContracts(context),
    forgetStale: (part) => forgetStale(context, part),
    clearError: () => clearError(context),
  };
}

function createWriterContext({ store, saveSchema, saveContracts }: WriterOptions): WriterContext {
  return {
    store,
    saveSchema,
    saveContracts,
    lastError: null,
    sheetFailure: null,
    reportedFailure: null,
    hasStaleSchema: false,
    hasStaleContracts: false,
    demanded: null,
    isSheetOwed: false,
    isContractsRefused: false,
    isSheetOnlyHere: false,
    isContractsOnlyHere: false,
    hasLaggingSchema: false,
    hasLaggingContracts: false,
    isWritingContracts: false,
    untouchedRevision: null,
    isHeld: false,
    hasBroughtContracts: false,
    inFlight: null,
  };
}

function tellFailure(context: WriterContext): SaveFailure | null {
  const { lastError, sheetFailure } = context;

  if (lastError === null) {
    context.reportedFailure = null;

    return null;
  }

  const isForeign =
    hasSign(lastError, SAVE_SIGN.isForeignProject) ||
    hasSign(sheetFailure, SAVE_SIGN.isForeignProject);
  const error = isForeign ? lastError : (sheetFailure ?? lastError);
  const isContractsOnly = sheetFailure === null;

  if (
    context.reportedFailure?.error !== error ||
    context.reportedFailure.isContractsOnly !== isContractsOnly
  ) {
    context.reportedFailure = { error, isContractsOnly };
  }

  return context.reportedFailure;
}

function demandSave(context: WriterContext): void {
  const { schemaRevision, contractsRevision } = context.store.getState();

  context.demanded = { schema: schemaRevision, contracts: contractsRevision };
  context.hasStaleSchema = true;
  context.isSheetOnlyHere = true;
}

function holdContracts(context: WriterContext): void {
  context.hasStaleContracts = true;
  context.isHeld = true;
  context.isContractsOnlyHere = true;
}

function forgetStale(context: WriterContext, part?: DocPart): void {
  if (part !== DOC_PART.contracts) {
    context.hasStaleSchema = false;
    context.demanded = null;
    context.isSheetOwed = false;
    context.hasLaggingSchema = false;
    context.isSheetOnlyHere = false;
  }

  if (part !== DOC_PART.schema) {
    context.hasStaleContracts = false;
    context.untouchedRevision = null;
    context.isHeld = false;
    context.isContractsRefused = false;
    context.hasLaggingContracts = false;
    context.isContractsOnlyHere = false;
  }
}

function clearError(context: WriterContext): void {
  context.lastError = null;
  context.sheetFailure = null;
}
