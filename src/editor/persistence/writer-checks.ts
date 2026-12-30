import type { PersistableState } from '@/common/types/editor/persistable-store';
import type { SaveSign, WriterContext } from '@/common/types/editor/persistence-writer';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';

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

// contracts that are not loaded cannot be dirty or stale: there is nothing to write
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
