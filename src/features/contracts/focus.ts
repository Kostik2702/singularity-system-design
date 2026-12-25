import { flushSync } from 'react-dom';
import type { ListRow } from './rows';

/** Куда положить фокус вида контрактов (FR-119): запрос выполняется один раз, по тому, что есть на экране. */
export type Target =
  | { k: 'row'; key: string }
  | { k: 'rowAt'; at: number }
  | { k: 'first' | 'detail' | 'panel' | 'retry' | 'startOver' | 'back' | 'field' };

const FILTER_FIELD = '[data-focus="filter"]';

const FOCUSABLE_FIELD =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"], [role="textbox"]';

/** Esc не уводит из поля ввода, открытого выпадающего списка и диалога (FR-24, S-03.5, S-19.2). */
export function escapeBelongsElsewhere(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) return true;
  const target = event.target;
  if (target instanceof Element && target.closest(FOCUSABLE_FIELD) !== null) return true;
  return document.querySelector('[role="dialog"], [role="listbox"]') !== null;
}

/** Куда вернуть фокус с кнопки объявления в списке: на возвращённую строку, если она видна, иначе на первую (G-12). */
export function backTarget(
  shown: readonly ListRow[],
  restores?: { edgeId: string; contractId: string },
): Target {
  const row = shown.find(
    (r) => r.edgeId === restores?.edgeId && r.contractId === restores?.contractId,
  );
  return row === undefined ? { k: 'first' } : { k: 'row', key: row.key };
}

export function findTarget(root: HTMLElement, target: Target): HTMLElement | null {
  const one = (selector: string) => root.querySelector<HTMLElement>(selector);
  const rows = [...root.querySelectorAll<HTMLElement>('[data-row-key]')];
  switch (target.k) {
    // Строку скрыл фильтр: фокус в его поле, на чужой строке Delete удалил бы чужой контракт (SSD-800).
    case 'row':
      return rows.find((el) => el.dataset['rowKey'] === target.key) ?? one(FILTER_FIELD);
    case 'rowAt':
      return rows[target.at] ?? rows.at(-1) ?? one(FILTER_FIELD) ?? one('[data-focus="empty"]');
    case 'first':
      return one('[data-row-key]') ?? one(FILTER_FIELD) ?? one('[data-focus="empty"]');
    // у контракта незнакомой формы правки и поля нет: заголовок (SSD-808, G-10)
    case 'field':
      return one('[data-focus="field"]') ?? one('[data-focus="detail"]');
    default:
      return one(`[data-focus="${target.k}"]`);
  }
}

/**
 * Сколько видимых строк стоит перед строкой по всему списку: на это место встаёт фокус после её удаления, в том
 * числе когда фильтр скрыл её саму (SSD-800; SSD-808, G-17).
 */
export function placeAmong(
  all: readonly ListRow[],
  shown: readonly ListRow[],
  key: string,
): number {
  const before = new Set(
    all
      .slice(
        0,
        all.findIndex((r) => r.key === key),
      )
      .map((r) => r.key),
  );
  return shown.filter((r) => before.has(r.key)).length;
}

const CONTROL = 'input, textarea, select, [role="combobox"]';

/** Части одного списка формы по месту: строки блока полей или карточки, без вложенных списков. */
const partsIn = (list: Element) =>
  list.querySelectorAll(list.hasAttribute('data-block') ? 'tbody > tr' : ':scope > [role="group"]');

/**
 * Удаляет часть и ставит фокус в первое поле той, что встала на её место, иначе предыдущей, иначе на кнопку
 * добавления этого списка (SSD-808, G-4). Следующая часть ищется по месту: id частей повторяются (SSD-802).
 */
export function removeAndFocus(button: Element, place: number, remove: () => void): void {
  const list = button.closest('[data-block], [data-parts]');
  const before = list === null ? 0 : partsIn(list).length;
  // DOM после команды нужен сразу: фокус ставится один раз, в этом же нажатии
  flushSync(remove);
  if (list === null) return;
  const left = partsIn(list);
  if (left.length >= before) return; // команда отказала: фокус остаётся
  const near = left[place] ?? left[place - 1];
  const target =
    near === undefined ? list.querySelector('[data-add]') : near.querySelector(CONTROL);
  (target as HTMLElement | null)?.focus();
}
