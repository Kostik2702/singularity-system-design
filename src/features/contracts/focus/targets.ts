import type { EdgeContractRef } from '../../../common/types/model/contracts/contract';
import type { FocusTarget } from '../../../common/types/features/contracts/focus';
import type { ContractListRow } from '../../../common/types/features/contracts/rows';
import { FOCUS_TARGET } from '../../../common/constants/features/focus-target';
import { rowsOf } from './list-places';

const FILTER_FIELD = '[data-focus="filter"]';

const FOCUSABLE_FIELD =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"], [role="textbox"]';

/** Esc не уводит из поля ввода, открытого выпадающего списка и диалога (FR-24, S-03.5, S-19.2). */
export function escapeBelongsElsewhere(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) {
    return true;
  }

  const target = event.target;

  if (target instanceof Element && target.closest(FOCUSABLE_FIELD) !== null) {
    return true;
  }

  return document.querySelector('[role="dialog"], [role="listbox"]') !== null;
}

/** Куда вернуть фокус с кнопки объявления в списке: на возвращённую строку, если она видна, иначе на первую (G-12). */
export function backTarget(
  shown: readonly ContractListRow[],
  restores?: EdgeContractRef,
): FocusTarget {
  const restored = shown.find(
    (row) => row.edgeId === restores?.edgeId && row.contractId === restores?.contractId,
  );

  return restored === undefined
    ? { k: FOCUS_TARGET.first }
    : { k: FOCUS_TARGET.row, key: restored.key };
}

function queryOne(root: HTMLElement, selector: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(selector);
}

/** What takes the focus when the list has no row for it. */
function emptyListTarget(root: HTMLElement): HTMLElement | null {
  return queryOne(root, FILTER_FIELD) ?? queryOne(root, '[data-focus="empty"]');
}

export function findTarget(root: HTMLElement, target: FocusTarget): HTMLElement | null {
  const rows = rowsOf(root);

  // Строку скрыл фильтр: фокус в его поле, на чужой строке Delete удалил бы чужой контракт (SSD-800).
  if (target.k === FOCUS_TARGET.row) {
    const wanted = rows.find((row) => row.dataset['rowKey'] === target.key);

    return wanted ?? queryOne(root, FILTER_FIELD);
  }

  if (target.k === FOCUS_TARGET.rowAt) {
    return rows[target.at] ?? rows.at(-1) ?? emptyListTarget(root);
  }

  if (target.k === FOCUS_TARGET.first) {
    return queryOne(root, '[data-row-key]') ?? emptyListTarget(root);
  }

  // у контракта незнакомой формы правки и поля нет: заголовок (SSD-808, G-10)
  if (target.k === FOCUS_TARGET.field) {
    return queryOne(root, '[data-focus="field"]') ?? queryOne(root, '[data-focus="detail"]');
  }

  return queryOne(root, `[data-focus="${target.k}"]`);
}

/**
 * Сколько видимых строк стоит перед строкой по всему списку: на это место встаёт фокус после её удаления, в том
 * числе когда фильтр скрыл её саму (SSD-800; SSD-808, G-17).
 */
export function placeAmong(
  all: readonly ContractListRow[],
  shown: readonly ContractListRow[],
  key: string,
): number {
  const place = all.findIndex((row) => row.key === key);
  const before = new Set(all.slice(0, place).map((row) => row.key));

  return shown.filter((row) => before.has(row.key)).length;
}
