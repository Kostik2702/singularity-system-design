import type { DocPart } from '../../common/types/editor/doc-part';
import type {
  WriterOptions,
  PartsWriter,
  SaveFailure,
  WriterContext,
} from '../../common/types/editor/persistence-writer';
import { SAVE_SIGN } from '../../common/constants/editor/save-sign';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { startCycle } from './write-cycle';
import { isAnyUnsaved, isContractsUnsaved, says } from './writer-checks';

export function createWriter(options: WriterOptions): PartsWriter {
  const context = createWriterContext(options);

  return {
    get inFlight() {
      return context.inFlight;
    },
    get lastError() {
      return context.lastError;
    },
    get contractsRefused() {
      return context.lastError !== null && context.sheetFailure === null;
    },
    get failure() {
      return tellFailure(context);
    },
    get diskStale() {
      return context.staleSchema || context.staleContracts;
    },
    get unsaved() {
      return isAnyUnsaved(context);
    },
    get contractsSettled() {
      return !isContractsUnsaved(context) && !context.contractsWriting;
    },
    start: (afterWrite, contractsOnly) => startCycle(context, afterWrite, contractsOnly),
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
    told: null,
    staleSchema: false,
    staleContracts: false,
    demanded: null,
    owed: false,
    contractsWriting: false,
    untouchedRev: null,
    held: false,
    brought: false,
    inFlight: null,
  };
}

function tellFailure(context: WriterContext): SaveFailure | null {
  const { lastError, sheetFailure } = context;

  if (lastError === null) {
    return (context.told = null);
  }

  const foreign =
    says(lastError, SAVE_SIGN.foreignProject) || says(sheetFailure, SAVE_SIGN.foreignProject);
  const error = foreign ? lastError : (sheetFailure ?? lastError);
  const contracts = sheetFailure === null;

  if (context.told?.error !== error || context.told.contracts !== contracts) {
    context.told = { error, contracts };
  }

  return context.told;
}

function demandSave(context: WriterContext): void {
  const { schemaRev, contractsRev } = context.store.getState();

  context.demanded = { schema: schemaRev, contracts: contractsRev };
  context.staleSchema = true;
}

function holdContracts(context: WriterContext): void {
  context.staleContracts = true;
  context.held = true;
}

function forgetStale(context: WriterContext, part?: DocPart): void {
  if (part !== DOC_PART.contracts) {
    context.staleSchema = false;
    context.demanded = null;
    context.owed = false;
  }

  if (part !== DOC_PART.schema) {
    context.staleContracts = false;
    context.untouchedRev = null;
    context.held = false;
  }
}

function clearError(context: WriterContext): void {
  context.lastError = null;
  context.sheetFailure = null;
}
