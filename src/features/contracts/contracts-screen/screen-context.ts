import type {
  ContractsScreenContext,
  ContractsScreenContextInput,
} from '@/common/types/features/contracts/contracts-screen';
import type { ContractListModel } from '@/common/types/features/contracts/rows';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { CONTRACT_LIST_KIND } from '@/common/constants/features/contracts/contract-list-kind';
import { filterModel } from '@/features/contracts/rows';

/** Drawing the list and picking the focus after a removal must filter alike. */
export function applyFilter(
  model: ContractListModel,
  filter: string | null,
  untitled: string,
): ContractListModel {
  const isFiltering = filter !== null && filter.trim() !== '';

  return isFiltering ? filterModel(model, filter, untitled) : model;
}

export function screenContextOf(input: ContractsScreenContextInput): ContractsScreenContext {
  const { t, slice, phase, view } = input;
  const isEdgeSelected = slice.selection.kind === CONTRACT_LIST_KIND.edge;
  const canEdit = phase === CONTRACTS_PHASE.ready && view.isLoaded && isEdgeSelected;
  const queueEnd = slice.edges[0]?.queueEnd ?? null;
  // `null`: there is no filter field, so no filter applies, as nothing could clear it.
  // The text stays in the state.
  const filter = canEdit && view.total > 1 ? view.typed : null;

  return {
    ...input,
    canEdit,
    addLabel: t(queueEnd === null ? 'add' : 'addMessage'),
    filter,
    visible: view.listing === null ? null : applyFilter(view.listing, filter, t('untitled')),
  };
}
