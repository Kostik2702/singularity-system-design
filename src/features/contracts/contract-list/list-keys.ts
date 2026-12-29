import type { ContractListEditing } from '../../../common/types/features/contracts/contract-list';
import type { ContractListModel } from '../../../common/types/features/contracts/rows';
import { KEYBOARD_KEY } from '../../../common/constants/shared/keyboard-key';

/** ↑ / ↓ на строке переходят к соседней строке (FR-118, Should). */
function moveFocus(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== KEYBOARD_KEY.arrowUp && event.key !== KEYBOARD_KEY.arrowDown) {
    return;
  }

  const target = event.target as HTMLElement;

  if (!target.matches('[data-row-key]')) {
    return;
  }

  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-row-key]')];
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

/** The keys of the list: the arrows walk the rows, Delete removes the row the focus is on. */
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

  if (!target.matches('[data-row-key]')) {
    return;
  }

  const row = model.rows.find((candidate) => candidate.key === target.dataset['rowKey']);

  if (row === undefined) {
    return;
  }

  event.preventDefault();

  // Зажатая клавиша удалила бы и следующие строки: фокус после удаления уже на соседе (SSD-800).
  if (!event.repeat) {
    edit.onDeleteRow(row);
  }
}
