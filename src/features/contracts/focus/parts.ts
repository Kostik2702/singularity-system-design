import { flushSync } from 'react-dom';

const CONTROL = 'input, textarea, select, [role="combobox"]';

/** Части одного списка формы по месту: строки блока полей или карточки, без вложенных списков. */
function partsIn(list: Element): NodeListOf<Element> {
  return list.querySelectorAll(
    list.hasAttribute('data-block') ? 'tbody > tr' : ':scope > [role="group"]',
  );
}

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
