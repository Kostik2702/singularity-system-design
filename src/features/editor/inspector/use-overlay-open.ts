import { useSyncExternalStore } from 'react';
import { isOverlayOpen } from '../../../canvas';

// Один наблюдатель на все поля: getSnapshot зовётся на каждом рендере каждого поля, обход
// документа в нём стоил бы десятки querySelector на один знак ввода.
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;
let open = false;

function onMutation(): void {
  const next = isOverlayOpen();
  if (next === open) return;
  open = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    open = isOverlayOpen();
    observer = new MutationObserver(onMutation);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['role', 'aria-modal', 'aria-hidden', 'inert'],
    });
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
      open = false;
    }
  };
}

/**
 * Реактивная обёртка над isOverlayOpen: окно открыто - true. Поля инспектора на это время
 * readOnly, иначе Ctrl/Cmd+Z в пустом поле окна откатывал бы поле за окном (стек нативных
 * правок общий на документ). readOnly сохраняет фокус и черновик, в отличие от disabled.
 */
export function useOverlayOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => false,
  );
}
