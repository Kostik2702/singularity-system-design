import type { PersistableState } from '../../common/types/editor/persistable-store';
import type { SaveSign, WriterContext } from '../../common/types/editor/persistence-writer';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';

export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function says(answer: unknown, sign: SaveSign): boolean {
  return (
    typeof answer === 'object' &&
    answer !== null &&
    (answer as Partial<Record<SaveSign, unknown>>)[sign] === true
  );
}

/** Nothing is edited since `demand`. */
export function isUnedited(
  context: WriterContext,
  { schemaRev, contractsRev }: Pick<PersistableState, 'schemaRev' | 'contractsRev'>,
): boolean {
  return context.demanded?.schema === schemaRev && context.demanded.contracts === contractsRev;
}

export function isSchemaUnsaved(context: WriterContext): boolean {
  return context.store.getState().schemaDirty || context.staleSchema;
}

// contracts that are not loaded cannot be dirty or stale: there is nothing to write
export function isContractsUnsaved(context: WriterContext): boolean {
  const state = context.store.getState();

  return (
    state.contracts.kind === CONTRACTS_PHASE.ready &&
    (state.contractsDirty || context.staleContracts)
  );
}

export function isAnyUnsaved(context: WriterContext): boolean {
  return isSchemaUnsaved(context) || isContractsUnsaved(context);
}
