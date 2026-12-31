import type { DocPart } from '@/common/types/editor/doc-part';
import type { PersistableState } from '@/common/types/editor/persistable-store';
import type { SaveSign, WriterContext } from '@/common/types/editor/persistence-writer';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { DOC_PART } from '@/common/constants/model/doc-part';

export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function hasSign(answer: unknown, sign: SaveSign): boolean {
  return (
    typeof answer === 'object' &&
    answer !== null &&
    (answer as Partial<Record<SaveSign, unknown>>)[sign] === true
  );
}

export function isUnedited(
  context: WriterContext,
  {
    schemaRevision,
    contractsRevision,
  }: Pick<PersistableState, 'schemaRevision' | 'contractsRevision'>,
): boolean {
  return (
    context.demanded?.schema === schemaRevision && context.demanded.contracts === contractsRevision
  );
}

export function isSchemaUnsaved(context: WriterContext): boolean {
  return context.store.getState().hasUnsavedSchema || context.hasStaleSchema;
}

// Contracts that are not loaded cannot be dirty or stale: there is nothing to write
export function isContractsUnsaved(context: WriterContext): boolean {
  const state = context.store.getState();

  return (
    state.contracts.kind === CONTRACTS_PHASE.ready &&
    (state.hasUnsavedContracts || context.hasStaleContracts)
  );
}

export function isAnyUnsaved(context: WriterContext): boolean {
  return isSchemaUnsaved(context) || isContractsUnsaved(context);
}

/** See `PartsWriter.windowOnlyPart`. */
export function findWindowOnlyPart(context: WriterContext): DocPart | null {
  const { hasUnsavedEdit, hasHalfSavedLink } = context.store.getState();

  // With an edit, or with half of a reversal on disk, the question speaks of the changes
  if (hasUnsavedEdit || hasHalfSavedLink) {
    return null;
  }

  // The sheet outweighs the contracts: they do not open without it
  if (context.isSheetOnlyHere && isSchemaUnsaved(context)) {
    return DOC_PART.schema;
  }

  return hasContractsOnlyHere(context) ? DOC_PART.contracts : null;
}

// With every list of the document empty there is nothing to lose
function hasContractsOnlyHere(context: WriterContext): boolean {
  const { contracts } = context.store.getState();

  if (contracts.kind !== CONTRACTS_PHASE.ready) {
    return false;
  }

  const hasContracts = Object.values(contracts.doc.edges).some((list) => list.length > 0);

  if (!hasContracts) {
    return false;
  }

  return context.isContractsOnlyHere && isContractsUnsaved(context);
}
