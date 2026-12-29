import type { ContractsBlock, ContractsLoadResult } from '../../common/types/editor/store';
import type { EditorStoreContext } from '../../common/types/editor/store-context';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { CONTRACTS_LOAD_RESULT } from '../../common/constants/editor/contracts-load-result';
import { CONTRACTS_READ_FAILURE } from '../../common/constants/editor/contracts-read-failure';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { contractCount, dropOrphans, emptyContractsFile } from '../../model/contracts/light';
import { reconciled } from './store-state';

export function beginContractsLoad(context: EditorStoreContext): number {
  const { contracts: phase } = context.get();

  if (phase.kind !== CONTRACTS_PHASE.unloaded && phase.kind !== CONTRACTS_PHASE.blocked) {
    return context.loadToken;
  }

  context.loadToken += 1;
  context.set({ contracts: { kind: CONTRACTS_PHASE.loading } });

  return context.loadToken;
}

export function cancelContractsLoad(context: EditorStoreContext): void {
  if (context.get().contracts.kind !== CONTRACTS_PHASE.loading) {
    return;
  }

  context.loadToken += 1;
  context.set({ contracts: { kind: CONTRACTS_PHASE.unloaded } });
}

export function settleContractsLoad(
  context: EditorStoreContext,
  token: number,
  result: ContractsLoadResult,
): void {
  const state = context.get();

  if (state.contracts.kind !== CONTRACTS_PHASE.loading || token !== context.loadToken) {
    return;
  }

  if (result.kind === CONTRACTS_LOAD_RESULT.blocked) {
    context.set({ contracts: { kind: CONTRACTS_PHASE.blocked, block: result.block } });

    return;
  }

  if (result.kind === CONTRACTS_LOAD_RESULT.absent) {
    const missing = missingBlock(state.schema, result.path);

    if (missing !== null) {
      context.set({ contracts: { kind: CONTRACTS_PHASE.blocked, block: missing } });

      return;
    }
  }

  const doc =
    result.kind === CONTRACTS_LOAD_RESULT.doc
      ? dropOrphans(result.doc, context.knownEdgeIds)
      : emptyContractsFile(state.schema.id);

  context.set({
    contracts: { kind: CONTRACTS_PHASE.ready, doc },
    schema: reconciled(state.schema, doc),
  });
}

export function releaseContracts(context: EditorStoreContext): boolean {
  const { schema: current, contracts: phase } = context.get();

  if (phase.kind !== CONTRACTS_PHASE.ready) {
    return true;
  }

  if (
    context.history.steps(DOC_PART.contracts) > 0 ||
    context.history.isDirtyPart(DOC_PART.contracts)
  ) {
    return false;
  }

  context.set({
    contracts: { kind: CONTRACTS_PHASE.unloaded },
    schema: reconciled(current, phase.doc),
  });

  return true;
}

/** No file while the index of the schema promises contracts (С-07), or null when it promises none. */
function missingBlock(schema: SchemaFile, path: string): ContractsBlock | null {
  let expected = 0;

  for (const edge of schema.edges) {
    expected += contractCount(edge);
  }

  return expected > 0 ? { code: CONTRACTS_READ_FAILURE.missing, path, expected } : null;
}
