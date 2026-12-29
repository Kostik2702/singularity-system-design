import { flushSync } from 'react-dom';
import type { ListRow } from './rows';

/** Куда положить фокус вида контрактов (FR-119): запрос выполняется один раз, по тому, что есть на экране. */
export type Target = (
  | { k: 'row'; key: string }
  | { k: 'rowAt'; at: number; key: string }
  | { k: 'first' | 'detail' | 'panel' | 'retry' | 'startOver' | 'back' | 'field' }
) & {
  /** Возврат из детали: список встаёт на прежнее место (FR-24). */
  returns?: boolean;
};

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

  if (list === null) {
    return;
  }

  const left = partsIn(list);

  if (left.length >= before) {
    // команда отказала: фокус остаётся
    return;
  }

  const near = left[place] ?? left[place - 1];
  const target =
    near === undefined ? list.querySelector('[data-add]') : near.querySelector(CONTROL);

  (target as HTMLElement | null)?.focus();
}

/** Места строк списка перед уходом в деталь: верх строки относительно области прокрутки (FR-24, SSD-873). */
export interface ListPlaces {
  /** Строка, с которой ушли. */
  left: string | undefined;
  /** Первой - она, дальше строки, видимые целиком, по порядку; `order` - номер среди строк на экране. */
  rows: readonly (readonly [key: string, top: number, order: number])[];
}

const rowsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-row-key]')];

// Пункт списка, а не кнопка в нём: его размер известен и без отрисовки содержимого (`content-visibility`).
const boxOf = (el: HTMLElement) => (el.closest('li') ?? el).getBoundingClientRect();

/** Видимая часть области прокрутки: ниже липкой строки действий, выше нижнего края. */
function visibleArea(root: HTMLElement) {
  const { top } = root.getBoundingClientRect();
  const bar = root.querySelector('[data-actions]')?.getBoundingClientRect().bottom ?? top;

  return { top: bar, bottom: top + root.clientHeight };
}

export function listPlaces(root: HTMLElement, left: string | undefined): ListPlaces {
  const origin = root.getBoundingClientRect().top;
  const area = visibleArea(root);
  const held: [string, number, number][] = [];
  const whole: [string, number, number][] = [];

  for (const [order, el] of rowsOf(root).entries()) {
    const key = el.dataset['rowKey']!;
    const box = boxOf(el);

    if (key === left) {
      held.push([key, box.top - origin, order]);
    } else if (box.top >= area.top - 0.5 && box.bottom <= area.bottom + 0.5) {
      whole.push([key, box.top - origin, order]);
    }
  }

  return { left, rows: [...held, ...whole] };
}

// Ключ «связь#место» (`rowKeyOf`): до «#» нет «/», иначе это «связь/id», где «#» - часть id.
const BY_PLACE = /^[^/]*#\d+$/;
const SETTLE_FRAMES = 10;
const STILL_FRAMES = 3;
const BY_HAND = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Возврат к списку: запомненная строка встаёт на своё место, а цель фокуса, которой не видно, сдвигает список ровно
 * настолько, чтобы стать видной. Соседние строки получают настоящую высоту уже после прокрутки, а WebKit место сам не
 * держит: поправка повторяется по кадрам, пока человек не взялся за список сам. Возвращает остановку.
 * После удаления удалённая строка (`target.key`) не в счёт: её ключ может достаться второй записи с тем же id. Ключ
 * «связь#место» сдвигается, такая строка ищется по порядку; остальные - по ключу.
 */
export function returnToList(
  root: HTMLElement,
  places: ListPlaces | null,
  target: Target,
): () => void {
  const el = findTarget(root, target);

  el?.focus({ preventScroll: true });
  const rows = rowsOf(root);
  const shown = new Map(rows.map((row) => [row.dataset['rowKey'], row]));
  const now = ([key, , order]: ListPlaces['rows'][number]) => {
    if (target.k === 'rowAt') {
      if (key === target.key) {
        return undefined;
      }

      if (BY_PLACE.test(key)) {
        return order === target.at ? undefined : rows[order - Number(order > target.at)];
      }
    }

    return shown.get(key);
  };

  const anchor = places?.rows.find((row) => now(row) !== undefined);
  const held = anchor && now(anchor);
  // строке, с которой ушли, хватает и части на виду: она остаётся на своём месте
  // на месте удалённой стоит другая строка: она нужна целиком
  const partEnough =
    target.k !== 'rowAt' && places?.left !== undefined && el?.dataset['rowKey'] === places.left;
  const apply = () => {
    if (anchor === undefined || held === undefined) {
      root.scrollTop = 0;
    } else {
      root.scrollTop += boxOf(held).top - root.getBoundingClientRect().top - anchor[1];
    }

    if (el === null) {
      return;
    }

    const box = boxOf(el);
    const area = visibleArea(root);

    if (partEnough && box.bottom > area.top && box.top < area.bottom) {
      return;
    }

    if (box.top < area.top) {
      root.scrollTop += box.top - area.top;
    } else if (box.bottom > area.bottom) {
      root.scrollTop += Math.min(box.bottom - area.bottom, box.top - area.top);
    }
  };

  let frame = 0;
  let frames = 0;
  let still = 0;
  const stop = () => {
    cancelAnimationFrame(frame);

    for (const type of BY_HAND) {
      document.removeEventListener(type, stop, true);
    }
  };

  const settle = () => {
    // строка ушла из списка: держать нечего
    if (held?.isConnected === false) {
      return stop();
    }

    const was = root.scrollTop;

    apply();
    still = Math.abs(root.scrollTop - was) < 1 ? still + 1 : 0;

    if (++frames < SETTLE_FRAMES && still < STILL_FRAMES) {
      frame = requestAnimationFrame(settle);
    } else {
      stop();
    }
  };

  apply();

  for (const type of BY_HAND) {
    document.addEventListener(type, stop, true);
  }

  frame = requestAnimationFrame(settle);

  return stop;
}
