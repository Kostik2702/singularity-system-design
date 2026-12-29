import type { ProjectSchemaEntry } from '../../../common/types/model/schema/project-file';

/** Id схем рядом с `id` в порядке близости: следующие, затем предыдущие. */
export function neighbours(rows: readonly ProjectSchemaEntry[], id: string): string[] {
  const at = rows.findIndex((schema) => schema.id === id);

  return [...rows.slice(at + 1), ...rows.slice(0, at).reverse()].map((schema) => schema.id);
}

/** Зовут, пока `el` в документе; ответ, для таймера: есть ли ещё экран (корень приложения). */
export function screenOf(el: Element): () => boolean {
  let root = el;

  while (root.parentElement && root.parentElement !== document.body) {
    root = root.parentElement;
  }

  return () => root.isConnected && root.hasChildNodes();
}

export function isFocusFree(): boolean {
  const active = document.activeElement;

  return active === null || active === document.body;
}

/** Фокус на первую из строк `ids`, что есть на экране, или на «+», если таких нет. Ищется в документе. */
export function focusRow(ids: readonly string[]) {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]')];
  const row = ids.map((id) => rows.find((el) => el.dataset.schemaId === id)).find(Boolean);
  const target =
    row?.querySelector<HTMLElement>('button') ??
    document.querySelector<HTMLElement>('[data-testid="create-schema"]');

  target?.focus();
}
