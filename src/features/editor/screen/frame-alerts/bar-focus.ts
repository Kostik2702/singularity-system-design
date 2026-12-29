import { screenOf } from '@/features/editor/left-panel';

/**
 * G-29: where the focus goes from a closed bar, the first of these on the screen: the row of the open schema, the
 * back button of the contracts view, the first row, "+".
 */
const AFTER_BAR = [
  '[data-testid="schema-item"][data-active="true"] button',
  '[data-testid="contracts-view"] [data-focus="back"]',
  '[data-testid="schema-item"] button',
  '[data-testid="create-schema"]',
];

export function focusAfterBar() {
  for (const selector of AFTER_BAR) {
    const target = document.querySelector<HTMLElement>(selector);

    if (target) {
      return target.focus();
    }
  }
}

export function handOnFocus(bar: HTMLElement | null) {
  if (!bar?.contains(document.activeElement)) {
    return;
  }

  const isAlive = screenOf(bar);

  setTimeout(() => {
    if (isAlive() && document.activeElement === document.body) {
      focusAfterBar();
    }
  }, 0);
}
