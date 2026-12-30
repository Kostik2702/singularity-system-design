import type { ContractListEditing } from '@/common/types/features/contracts/contract-list';
import type { ContractListModel } from '@/common/types/features/contracts/rows';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import { DOM_SELECTOR } from '@/common/constants/shared/dom-selector';

function moveFocus(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== KEYBOARD_KEY.arrowUp && event.key !== KEYBOARD_KEY.arrowDown) {
    return;
  }

  const target = event.target as HTMLElement;

  if (!target.matches(DOM_SELECTOR.contractRow)) {
    return;
  }

  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(DOM_SELECTOR.contractRow)];
  const next = rows[rows.indexOf(target) + (event.key === KEYBOARD_KEY.arrowDown ? 1 : -1)];

  if (next === undefined) {
    return;
  }

  event.preventDefault();
  next.focus();
}

function isDeleteKey({ key }: React.KeyboardEvent<HTMLElement>): boolean {
  return key === KEYBOARD_KEY.delete || key === KEYBOARD_KEY.backspace;
}

export function handleListKeyDown(
  event: React.KeyboardEvent<HTMLElement>,
  model: ContractListModel,
  edit: ContractListEditing | undefined,
): void {
  moveFocus(event);

  if (edit === undefined || !isDeleteKey(event)) {
    return;
  }

  const target = event.target as HTMLElement;

  if (!target.matches(DOM_SELECTOR.contractRow)) {
    return;
  }

  const row = model.rows.find((candidate) => candidate.key === target.dataset['rowKey']);

  if (row === undefined) {
    return;
  }

  event.preventDefault();

  // A held key would delete the next rows too: the focus is already on the neighbour.
  if (!event.repeat) {
    edit.onDeleteRow(row);
  }
}
