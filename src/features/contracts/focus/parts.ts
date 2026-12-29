import { flushSync } from 'react-dom';

const CONTROL = 'input, textarea, select, [role="combobox"]';

function partsIn(list: Element): NodeListOf<Element> {
  return list.querySelectorAll(
    list.hasAttribute('data-block') ? 'tbody > tr' : ':scope > [role="group"]',
  );
}

/** The next part is found by its place, not by id: part ids can repeat. */
export function removeAndFocus(button: Element, place: number, remove: () => void): void {
  const list = button.closest('[data-block], [data-parts]');
  const before = list === null ? 0 : partsIn(list).length;

  // The DOM must be updated now: the focus is set once, within this same event.
  flushSync(remove);

  if (list === null) {
    return;
  }

  const left = partsIn(list);

  if (left.length >= before) {
    // The command refused to remove: the focus stays.
    return;
  }

  const near = left[place] ?? left[place - 1];
  const target =
    near === undefined ? list.querySelector('[data-add]') : near.querySelector(CONTROL);

  (target as HTMLElement | null)?.focus();
}
