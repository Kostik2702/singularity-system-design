import type {
  ContractsScreenContext,
  ContractsScreenContextInput,
} from '../../../common/types/features/contracts/contracts-screen';
import type { ContractListModel } from '../../../common/types/features/contracts/rows';
import { CONTRACTS_PHASE } from '../../../common/constants/editor/contracts-phase';
import { CONTRACT_LIST_KIND } from '../../../common/constants/features/contract-list-kind';
import { filterModel } from '../rows';

/** Список под набранным фильтром; один и для отрисовки, и для выбора строки после удаления. */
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
  // null - поля фильтра нет, и фильтр не действует: снять его было бы нечем. Текст остаётся в состоянии (SSD-800).
  const filter = canEdit && view.total > 1 ? view.typed : null;

  return {
    ...input,
    canEdit,
    addLabel: t(queueEnd === null ? 'add' : 'addMessage'),
    filter,
    visible: view.listing === null ? null : applyFilter(view.listing, filter, t('untitled')),
  };
}
