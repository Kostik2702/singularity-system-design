import { useEffect, useRef } from 'react';
import { focusRow, isFocusFree, screenOf } from '@/features/editor/left-panel/focus-row';

const ROW_SELECTOR = '[data-schema-id]';

/**
 * Строка `id` ушла из списка, а с ней фокус: он переходит на соседнюю, как после удаления (SSD-835, FR-10).
 * Ждёт два такта: окно вопроса возвращает фокус туда, откуда его взяло, только после первого.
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

  // не селектором: id в project.json - любая строка
  const rows = [...document.querySelectorAll<HTMLElement>(ROW_SELECTOR)];

  if (!rows.some((row) => row.dataset.schemaId === id)) {
    focusRow(ids);
  }
}

export function useChosenRow(activeId: string | null, onSelect: (id: string) => void) {
  const section = useRef<HTMLElement>(null);
  // the row chosen here takes the focus on its screen when nothing holds it: a click in WebKit leaves it nowhere, and
  // the project button of the new top bar, whose effect runs after this one, would take it (SSD-945)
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
  // not `focusRow`: the list keeps its scroll here (FR-8). By dataset, not a selector: an id is any string
  const found = section?.querySelectorAll<HTMLElement>(ROW_SELECTOR) ?? [];
  const row = [...found].find((element) => element.dataset.schemaId === id);

  row?.querySelector('button')?.focus({ preventScroll: true });
}
