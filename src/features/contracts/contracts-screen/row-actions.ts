import type { ContractRowActions } from '@/common/types/features/contracts/contract-row';
import type {
  ContractRowInGroup,
  ContractsScreenContext,
} from '@/common/types/features/contracts/contracts-screen';
import type {
  ContractListModel,
  ContractListRow,
  UnreadContractRecord,
} from '@/common/types/features/contracts/rows';
import type { ContractRowPlaceFocusTarget } from '@/common/types/features/contracts/focus';
import type { SliceEdge } from '@/common/types/features/contracts/slice';
import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import { FOCUS_TARGET } from '@/common/constants/features/contracts/focus-target';
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts/contracts-level';
import { placeAmong } from '@/features/contracts/focus';
import { buildListModel, isAddressable } from '@/features/contracts/rows';
import { openContract } from './navigation';
import { applyFilter } from './screen-context';
import { listNav } from './use-screen-view';

export function edgeOfRow(edges: readonly SliceEdge[], row: ContractListRow): SliceEdge {
  const edge = edges.find((candidate) => candidate.id === row.edgeId) ?? edges[0];

  if (edge === undefined) {
    throw new Error('A contract row without its connection');
  }

  return edge;
}

function openNew(screen: ContractsScreenContext, edgeId: string, contractId: string): void {
  openContract(screen, {
    key: screen.view.selectedKey,
    level: CONTRACTS_LEVEL.detail,
    rowKey: `${edgeId}/${contractId}`,
    isEditing: true,
  });
}

export function addNew(screen: ContractsScreenContext): void {
  const { canEdit, slice, edit, view } = screen;
  const [first] = slice.edges;

  if (!canEdit || first === undefined) {
    return;
  }

  if (first.queueEnd !== null) {
    view.setPicking(true);

    return;
  }

  const id = edit.addContract(first);

  if (id !== null) {
    openNew(screen, first.id, id);
  }
}

export function addMessage(screen: ContractsScreenContext, source: EdgeContractRef | null): void {
  const { slice, edit, view } = screen;
  const [first] = slice.edges;

  view.setPicking(false);

  if (first === undefined) {
    return;
  }

  const id = edit.addMessage(first, source);

  if (id !== null) {
    openNew(screen, first.id, id);
  }
}

// The target is a place, not the neighbour's key: with a repeated id keys change on removal.
function removeRecord(
  { t, slice, edit, view }: ContractsScreenContext,
  row: ContractListRow,
  all: ContractListModel,
): ContractRowPlaceFocusTarget | null {
  // `typed`, not `filter`: with one row the filter is off, but then there is only one place.
  const at = placeAmong(all.rows, applyFilter(all, view.typed, t('untitled')).rows, row.key);
  const isRemoved = edit.remove(edgeOfRow(slice.edges, row), row.contractId);

  if (!isRemoved) {
    return null;
  }

  return { kind: FOCUS_TARGET.rowAt, at, key: row.key };
}

export function removeRow(screen: ContractsScreenContext, row: ContractListRow): void {
  const { listing } = screen.view;

  if (!isAddressable(row)) {
    return;
  }

  if (listing !== null) {
    const target = removeRecord(screen, row, listing);

    if (target !== null) {
      screen.focus.requestFocus(target);
    }
  }
}

export function removeOpen(screen: ContractsScreenContext): void {
  const { slice, view, focus } = screen;
  const { row } = view;

  if (row === undefined || !isAddressable(row)) {
    return;
  }

  const all = buildListModel(slice);

  if (all === null) {
    return;
  }

  const target = removeRecord(screen, row, all);

  if (target === null) {
    return;
  }

  // Go to the list now, not when the row vanishes: a repeated id passes its key to the next record.
  focus.shouldSkipListRef.current = true; // Or the list entry talks over "Contract removed"
  focus.requestFocus({ ...target, isReturn: true });
  view.setNav(listNav(view.selectedKey));
}

export function duplicateRow(screen: ContractsScreenContext, row: ContractListRow): void {
  const edge = edgeOfRow(screen.slice.edges, row);
  const id = screen.edit.duplicate(edge, row.contractId);

  if (id === null) {
    return;
  }

  // A copy opens in edit mode, from the list and from the detail alike.
  // A contract of an unknown form has no edit mode, and neither has its copy.
  openContract(
    screen,
    {
      key: screen.view.selectedKey,
      level: CONTRACTS_LEVEL.detail,
      rowKey: `${edge.id}/${id}`,
      isEditing: row.read.isKnown,
    },
    row.key,
  );
}

function recordPlaceOf(edge: SliceEdge, neighbour: ContractListRow): number | undefined {
  // `contractId` does not find a neighbour without an id, and finds the first record
  // for a repeated one: its position is `index`.
  if (!isAddressable(neighbour)) {
    return neighbour.index;
  }

  return edge.contracts?.findIndex(
    (record) => (record as UnreadContractRecord | null)?.id === neighbour.contractId,
  );
}

function moveRow(
  screen: ContractsScreenContext,
  { row, group }: ContractRowInGroup,
  delta: -1 | 1,
): void {
  const edge = edgeOfRow(screen.slice.edges, row);
  const neighbour = group.rows[group.rows.indexOf(row) + delta];

  if (neighbour === undefined || neighbour.edgeId !== row.edgeId) {
    return;
  }

  const to = recordPlaceOf(edge, neighbour);

  if (to !== undefined && to >= 0) {
    screen.edit.move(edge, row.contractId, to);
  }
}

export function rowActionsOf(
  screen: ContractsScreenContext,
  place: ContractRowInGroup,
): ContractRowActions | undefined {
  const { row, group } = place;

  // Without its own id the commands cannot find the record, so the row offers no actions.
  if (!isAddressable(row)) {
    return undefined;
  }

  const at = group.rows.indexOf(row);
  const actions: ContractRowActions = {
    onDuplicate: () => duplicateRow(screen, row),
    onDelete: () => removeRow(screen, row),
  };

  if (at > 0) {
    actions.onUp = () => moveRow(screen, place, -1);
  }

  if (at < group.rows.length - 1) {
    actions.onDown = () => moveRow(screen, place, 1);
  }

  return actions;
}
