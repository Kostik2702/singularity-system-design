import { useMemo, useState } from 'react';
import type {
  ContractListFilter,
  ContractsLevel,
  ContractsNav,
  ContractsScreenView,
  ContractsScreenViewInput,
  ContractsShown,
} from '@/common/types/features/contracts/contracts-screen';
import type {
  ContractDetailModel,
  ContractListModel,
} from '@/common/types/features/contracts/rows';
import type { ContractsPhaseKind } from '@/common/types/features/contracts/slice';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts-level';
import { buildDetailModel, buildListModel } from '@/features/contracts/rows';
import { selectionKey } from '@/features/contracts/slice';

export function listNav(selectedKey: string): ContractsNav {
  return { key: selectedKey, level: CONTRACTS_LEVEL.list, rowKey: null, editing: false };
}

/** How many rows the selection has, filtered out ones included. */
function totalOf(listing: ContractListModel | null, detail: ContractDetailModel | null): number {
  return listing?.rows.length ?? detail?.keys.length ?? 0;
}

function shownOf(
  listing: ContractListModel | null,
  detail: ContractDetailModel | null,
): ContractsShown {
  const row = detail?.row;

  return {
    isLoaded: listing !== null || detail !== null,
    kind: listing?.kind ?? detail?.kind,
    total: totalOf(listing, detail),
    row,
    level: row === undefined ? CONTRACTS_LEVEL.list : CONTRACTS_LEVEL.detail,
  };
}

/** The open contract is no longer among the records of a document that is read. */
function isRowGone(
  level: ContractsLevel,
  phase: ContractsPhaseKind,
  detail: ContractDetailModel | null,
): boolean {
  if (level !== CONTRACTS_LEVEL.detail || phase !== CONTRACTS_PHASE.ready) {
    return false;
  }

  return detail !== null && detail.row === undefined;
}

/** Goes to the list in the render that finds the contract gone; returns how many times that happened. */
function useGoneReset(isGone: boolean, toList: () => void): number {
  const [goneCount, setGoneCount] = useState(0);

  if (isGone) {
    // FR-27: открытый контракт исчез; сброс уровня и сигнал объявлению - в самой отрисовке, до фиксации.
    toList();
    setGoneCount((count) => count + 1);
  }

  return goneCount;
}

export function useScreenView({
  slice,
  selection,
  phase,
}: ContractsScreenViewInput): ContractsScreenView {
  const [isPicking, setPicking] = useState(false);
  const [filterState, setFilterState] = useState<ContractListFilter>({
    key: '',
    text: '',
  });

  const selectedKey = selectionKey(selection);
  const typed = filterState.key === selectedKey ? filterState.text : '';
  const [nav, setNav] = useState<ContractsNav>(listNav(selectedKey));
  const current: ContractsNav = nav.key === selectedKey ? nav : listNav(selectedKey);
  // Список строится на уровне списка, на детали - только открытая строка и порядок ключей: набор в поле большого
  // контракта не описывает заново сотни соседей (NFR-06).
  const isAtList = current.level === CONTRACTS_LEVEL.list;
  const listing = useMemo(() => (isAtList ? buildListModel(slice) : null), [slice, isAtList]);
  const detail = useMemo(
    () => (isAtList ? null : buildDetailModel(slice, current.rowKey ?? '')),
    [slice, isAtList, current.rowKey],
  );
  const isGone = isRowGone(current.level, phase, detail);
  const goneCount = useGoneReset(isGone, () => setNav(listNav(selectedKey)));

  return {
    selectedKey,
    typed,
    current,
    setNav,
    listing,
    detail,
    ...shownOf(listing, detail),
    goneCount,
    isPicking,
    setPicking,
    setFilterState,
  };
}
