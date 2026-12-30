import { useEffect, useRef } from 'react';
import { afterTwoTicks } from '@/features/app-context';
import { focusRow, isFocusFree, screenOf } from '@/features/editor/left-panel/focus-row';

const ROW_SELECTOR = '[data-schema-id]';
// A row, or the name field that stands instead of it
const LISTED_SELECTOR = `${ROW_SELECTOR}, [data-renamed-id]`;

/** The row `id` has left the list with the focus: a neighbour takes it. */
export function passFocusOn(element: Element, id: string, ids: readonly string[]) {
  const isScreenAlive = screenOf(element);

  afterTwoTicks(() => focusInsteadOf(isScreenAlive, id, ids));
}

function focusInsteadOf(isScreenAlive: () => boolean, id: string, ids: readonly string[]) {
  if (!isScreenAlive() || !isFocusFree()) {
    return;
  }

  // Looked at only now: a row is also reported gone when it is merely drawn anew
  if (!isListed(id)) {
    focusRow(ids);
  }
}

function isListed(id: string): boolean {
  // Not a selector: an id in `project.json` is any string
  const listed = [...document.querySelectorAll<HTMLElement>(LISTED_SELECTOR)];

  return listed.some(({ dataset }) => dataset.schemaId === id || dataset.renamedId === id);
}

export function useChosenRow(activeId: string | null, onSelect: (id: string) => void) {
  const section = useRef<HTMLElement>(null);
  // The chosen row takes the focus when nothing holds it: a click in WebKit leaves it nowhere, and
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
  // Not `focusRow`: the list keeps its scroll here. By dataset, not a selector: an id is any string
  const found = section?.querySelectorAll<HTMLElement>(ROW_SELECTOR) ?? [];
  const row = [...found].find((element) => element.dataset.schemaId === id);

  row?.querySelector('button')?.focus({ preventScroll: true });
}
