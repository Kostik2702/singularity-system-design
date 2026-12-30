import type {
  ContractsNav,
  ContractsScreenContext,
  ContractsScreenView,
} from '@/common/types/features/contracts/contracts-screen';
import type { FocusTarget } from '@/common/types/features/contracts/focus';
import type { ContractListRow } from '@/common/types/features/contracts/rows';
import { FOCUS_TARGET } from '@/common/constants/features/contracts/focus-target';
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts/contracts-level';
import { listPlaces } from '@/features/contracts/focus';
import { listNav } from './use-screen-view';

export function openContract(
  { edit, view, focus }: ContractsScreenContext,
  next: ContractsNav,
  from?: string,
): void {
  const { rootRef, placesRef, requestFocus } = focus;

  // Only leaving the list records its place: moves inside the detail must not overwrite it.
  if (view.level === CONTRACTS_LEVEL.list && rootRef.current !== null) {
    placesRef.current = { key: view.selectedKey, ...listPlaces(rootRef.current, from) };
  }

  edit.clearJoined();
  view.setNav(next);
  requestFocus({ kind: next.isEditing ? FOCUS_TARGET.field : FOCUS_TARGET.detail });
}

export function openRow(screen: ContractsScreenContext, row: ContractListRow): void {
  const next: ContractsNav = {
    key: screen.view.selectedKey,
    level: CONTRACTS_LEVEL.detail,
    rowKey: row.key,
    isEditing: false,
  };

  openContract(screen, next, row.key);
}

export function backToList({ edit, view, focus }: ContractsScreenContext): void {
  edit.clearJoined();
  const target: FocusTarget =
    view.row === undefined
      ? { kind: FOCUS_TARGET.first }
      : { kind: FOCUS_TARGET.row, key: view.row.key };

  focus.requestFocus({ ...target, isReturn: true });
  view.setNav(listNav(view.selectedKey));
}

export function goBack(screen: ContractsScreenContext): void {
  if (screen.view.level === CONTRACTS_LEVEL.detail) {
    backToList(screen);

    return;
  }

  const { onExit } = screen;

  onExit();
}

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
      isEditing: view.current.isEditing,
    });
  }
}

export function toggleEditing({ view, focus }: ContractsScreenContext): void {
  const { current } = view;

  view.setNav({ ...current, isEditing: !current.isEditing });
  focus.requestFocus({ kind: current.isEditing ? FOCUS_TARGET.detail : FOCUS_TARGET.field });
}
