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
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts/contracts-level';
import { buildDetailModel, buildListModel } from '@/features/contracts/rows';
import { selectionKey } from '@/features/contracts/slice';

export function listNav(selectedKey: string): ContractsNav {
  return { key: selectedKey, level: CONTRACTS_LEVEL.list, rowKey: null, isEditing: false };
}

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

function useGoneReset(isGone: boolean, toList: () => void): number {
  const [goneCount, setGoneCount] = useState(0);

  if (isGone) {
    // Reset during the render, so a detail without its contract is never committed;
    // the count tells the effect to announce it.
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
  // The list is built only on the list level: typing in a large contract
  // must not describe hundreds of neighbours again.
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
