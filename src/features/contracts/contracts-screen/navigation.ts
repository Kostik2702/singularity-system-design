import type {
  ContractsNav,
  ContractsScreenContext,
  ContractsScreenView,
} from '../../../common/types/features/contracts/contracts-screen';
import type { FocusTarget } from '../../../common/types/features/contracts/focus';
import type { ContractListRow } from '../../../common/types/features/contracts/rows';
import { FOCUS_TARGET } from '../../../common/constants/features/focus-target';
import { CONTRACTS_LEVEL } from '../../../common/constants/features/contracts-level';
import { listPlaces } from '../focus';
import { listNav } from './use-screen-view';

// FR-3: любой вход в правку просит первое обязательное поле, чтение - заголовок
export function openContract(
  { edit, view, focus }: ContractsScreenContext,
  next: ContractsNav,
  from?: string,
): void {
  const { rootRef, placesRef, requestFocus } = focus;

  // переходы внутри детали место списка не меняют
  if (view.level === CONTRACTS_LEVEL.list && rootRef.current !== null) {
    placesRef.current = { key: view.selectedKey, ...listPlaces(rootRef.current, from) };
  }

  edit.clearJoined();
  view.setNav(next);
  requestFocus({ k: next.editing ? FOCUS_TARGET.field : FOCUS_TARGET.detail });
}

export function openRow(screen: ContractsScreenContext, row: ContractListRow): void {
  const next: ContractsNav = {
    key: screen.view.selectedKey,
    level: CONTRACTS_LEVEL.detail,
    rowKey: row.key,
    editing: false,
  };

  openContract(screen, next, row.key);
}

export function backToList({ edit, view, focus }: ContractsScreenContext): void {
  edit.clearJoined();
  const target: FocusTarget =
    view.row === undefined ? { k: FOCUS_TARGET.first } : { k: FOCUS_TARGET.row, key: view.row.key };

  focus.requestFocus({ ...target, returns: true });
  view.setNav(listNav(view.selectedKey));
}

/** One level up: from a contract to the list, from the list to the schema. */
export function goBack(screen: ContractsScreenContext): void {
  if (screen.view.level === CONTRACTS_LEVEL.detail) {
    backToList(screen);

    return;
  }

  const { onExit } = screen;

  onExit();
}

/** The place of the open row among the rows of the selection; -1 when no row is open. */
export function openIndexOf({ detail, row }: ContractsScreenView): number {
  return detail !== null && row !== undefined ? detail.keys.indexOf(row.key) : -1;
}

export function stepBy(screen: ContractsScreenContext, delta: number): void {
  const { view } = screen;
  const nextKey = view.detail?.keys[openIndexOf(view) + delta];

  if (nextKey !== undefined) {
    openContract(screen, {
      key: view.selectedKey,
      level: CONTRACTS_LEVEL.detail,
      rowKey: nextKey,
      editing: view.current.editing,
    });
  }
}

export function toggleEditing({ view, focus }: ContractsScreenContext): void {
  const { current } = view;

  view.setNav({ ...current, editing: !current.editing });
  focus.requestFocus({ k: current.editing ? FOCUS_TARGET.detail : FOCUS_TARGET.field });
}
