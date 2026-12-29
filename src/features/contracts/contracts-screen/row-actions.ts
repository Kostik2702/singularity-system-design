import type { ContractRowActions } from '../../../common/types/features/contracts/contract-row';
import type {
  ContractRowInGroup,
  ContractsScreenContext,
} from '../../../common/types/features/contracts/contracts-screen';
import type {
  ContractListModel,
  ContractListRow,
  UnreadContractRecord,
} from '../../../common/types/features/contracts/rows';
import type { ContractRowPlaceFocusTarget } from '../../../common/types/features/contracts/focus';
import type { SliceEdge } from '../../../common/types/features/contracts/slice';
import type { EdgeContractRef } from '../../../common/types/model/contracts/contract';
import { FOCUS_TARGET } from '../../../common/constants/features/focus-target';
import { CONTRACTS_LEVEL } from '../../../common/constants/features/contracts-level';
import { placeAmong } from '../focus';
import { buildListModel, isAddressable } from '../rows';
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
    editing: true,
  });
}

/** "Add": a new contract, or on a queue the choice of a message first. */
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

/** Removes the record; returns where the focus goes, `null` - the record stayed. */
// Одно правило для списка и детали (SSD-800, SSD-808): место, а не ключ соседа, - у повтора id ключ меняется.
function removeRecord(
  { t, slice, edit, view }: ContractsScreenContext,
  row: ContractListRow,
  all: ContractListModel,
): ContractRowPlaceFocusTarget | null {
  // `typed`, а не `filter`: при одной строке фильтр не действует, но и место тогда одно
  const at = placeAmong(all.rows, applyFilter(all, view.typed, t('untitled')).rows, row.key);
  const isRemoved = edit.remove(edgeOfRow(slice.edges, row), row.contractId);

  if (!isRemoved) {
    return null;
  }

  return { k: FOCUS_TARGET.rowAt, at, key: row.key };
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

  // В список сразу, а не по исчезновению строки: при повторе id её ключ переходит ко второй записи (FR-2).
  focus.shouldSkipListRef.current = true; // вход в список не затирает «Контракт удалён»
  focus.requestFocus({ ...target, returns: true });
  view.setNav(listNav(view.selectedKey));
}

export function duplicateRow(screen: ContractsScreenContext, row: ContractListRow): void {
  const edge = edgeOfRow(screen.slice.edges, row);
  const id = screen.edit.duplicate(edge, row.contractId);

  if (id === null) {
    return;
  }

  // FR-126: деталь копии открывается в режиме правки и из строки списка, и из детали (в том числе из чтения);
  // копия контракта незнакомой формы правки не имеет.
  openContract(
    screen,
    {
      key: screen.view.selectedKey,
      level: CONTRACTS_LEVEL.detail,
      rowKey: `${edge.id}/${id}`,
      editing: row.read.known,
    },
    row.key,
  );
}

/** Where the neighbour of a moved row lies among the records of the connection. */
function recordPlaceOf(edge: SliceEdge, neighbour: ContractListRow): number | undefined {
  // Сосед без id (SSD-659) и повтор id (SSD-674) по contractId запись не находят (повтор нашёл бы первую): их позиция - index.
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

  // Без собственного id (SSD-649, SSD-654) команды не находят запись: строка не предлагает никаких действий.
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
