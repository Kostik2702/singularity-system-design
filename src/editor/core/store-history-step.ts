import { applyPatches } from 'immer';
import type { ChangePatches, PartPatches } from '../../common/types/editor/history';
import type { ChangedDocuments, ContractsPhase } from '../../common/types/editor/store';
import type { EditorStoreContext } from '../../common/types/editor/store-context';
import type { ReadyContractsPhase } from '../../common/types/editor/ready-contracts-phase';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import type { HISTORY_STEP } from '../../common/constants/editor/history-step';
import type { ValueOf } from '../../common/types/shared/value-of';
import { unpackPatches } from './history-patches';
import { publish, reconciledReturned } from './store-state';

/** Applies one side (`undo` or `redo`) of a history entry to the parts it touches. */
export function applyHistoryStep(
  context: EditorStoreContext,
  entry: PartPatches | null,
  side: ValueOf<typeof HISTORY_STEP>,
): void {
  if (entry === null) {
    return;
  }

  const { schema: baseSchema, contracts: phase } = context.get();
  const next: ChangedDocuments = {};

  if (entry.schema !== undefined) {
    next.schema = applyPatches(baseSchema, unpackPatches(entry.schema[side]));
  }

  if (entry.contracts !== undefined) {
    next.contracts = steppedContracts(phase, entry.contracts, side);
  }

  const held = next.contracts ?? phase;

  if (next.schema !== undefined && held.kind === CONTRACTS_PHASE.ready) {
    next.schema = reconciledReturned(baseSchema, next.schema, held.doc);
  }

  publish(context, next);
}

function steppedContracts(
  phase: ContractsPhase,
  change: ChangePatches,
  side: ValueOf<typeof HISTORY_STEP>,
): ReadyContractsPhase {
  // A step of the contracts exists only while the document is held: `releaseContracts` refuses then.
  // The history has moved already, so a step that cannot be applied must not pass unnoticed.
  if (phase.kind !== CONTRACTS_PHASE.ready) {
    throw new Error(
      `A history step of the contracts cannot be applied: the contracts are ${phase.kind}`,
    );
  }

  return { kind: CONTRACTS_PHASE.ready, doc: applyPatches(phase.doc, unpackPatches(change[side])) };
}
