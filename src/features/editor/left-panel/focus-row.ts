import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import { DOM_SELECTOR } from '@/common/constants/shared/dom-selector';

/** By closeness: the following rows first, then the previous ones. */
export function neighbours(rows: readonly ProjectSchemaEntry[], id: string): string[] {
  const at = rows.findIndex((schema) => schema.id === id);

  return [...rows.slice(at + 1), ...rows.slice(0, at).reverse()].map((schema) => schema.id);
}

/**
 * Call while `element` is in the document. The returned check says, for a timer, whether the screen (the
 * application root) still stands.
 */
export function screenOf(element: Element): () => boolean {
  let root = element;

  while (root.parentElement && root.parentElement !== document.body) {
    root = root.parentElement;
  }

  return () => root.isConnected && root.hasChildNodes();
}

export function isFocusFree(): boolean {
  const active = document.activeElement;

  return active === null || active === document.body;
}

/** Searches the whole document; with none of `ids` on the screen, "+" takes the focus. */
export function focusRow(ids: readonly string[]) {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]')];
  const row = ids
    .map((id) => rows.find((element) => element.dataset.schemaId === id))
    .find(Boolean);
  const target =
    row?.querySelector<HTMLElement>('button') ??
    document.querySelector<HTMLElement>(DOM_SELECTOR.newSchemaButton);

  target?.focus();
}
