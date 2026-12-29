import { useEffect, useRef } from 'react';
import { focusRow, isFocusFree, screenOf } from '@/features/editor/left-panel/focus-row';

const ROW_SELECTOR = '[data-schema-id]';

/**
 * The row `id` has left the list with the focus: a neighbour takes it. Two tasks later, because the
 * window of a question gives the focus back only after the first one.
 */
export function passFocusOn(element: Element, id: string, ids: readonly string[]) {
  const isScreenAlive = screenOf(element);

  setTimeout(() => {
    setTimeout(() => focusInsteadOf(isScreenAlive, id, ids), 0);
  }, 0);
}

function focusInsteadOf(isScreenAlive: () => boolean, id: string, ids: readonly string[]) {
  if (!isScreenAlive() || !isFocusFree()) {
    return;
  }

  // not a selector: an id in `project.json` is any string
  const rows = [...document.querySelectorAll<HTMLElement>(ROW_SELECTOR)];

  if (!rows.some((row) => row.dataset.schemaId === id)) {
    focusRow(ids);
  }
}

export function useChosenRow(activeId: string | null, onSelect: (id: string) => void) {
  const section = useRef<HTMLElement>(null);
  // the chosen row takes the focus when nothing holds it: a click in WebKit leaves it nowhere, and
  // the project button of the new header, whose effect runs after this one, would take it
  const chosen = useRef<string | null>(null);

  useEffect(() => {
    if (activeId === null || chosen.current !== activeId) {
      return;
    }

    chosen.current = null;

    if (isFocusFree()) {
      focusInPlace(section.current, activeId);
    }
  }, [activeId]);

  function select(id: string) {
    chosen.current = id;
    onSelect(id);
  }

  return { section, select };
}

function focusInPlace(section: HTMLElement | null, id: string) {
  // not `focusRow`: the list keeps its scroll here. By dataset, not a selector: an id is any string
  const found = section?.querySelectorAll<HTMLElement>(ROW_SELECTOR) ?? [];
  const row = [...found].find((element) => element.dataset.schemaId === id);

  row?.querySelector('button')?.focus({ preventScroll: true });
}
