import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { isOverlayOpen } from '../../../canvas';

// Один наблюдатель на все поля: getSnapshot зовётся на каждом рендере каждого поля, обход
// документа в нём стоил бы десятки querySelector на один знак ввода.
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;
let open = false;

function onMutation(): void {
  const next = isOverlayOpen();

  if (next === open) {
    return;
  }

  open = next;

  for (const listener of [...listeners]) {
    listener();
  }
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

/**
 * Поле, оставшееся в фокусе под окном, теряет его при открытии окна: blur идёт тем же путём, что
 * обычный уход из поля (onBlur поля), а значение в модель уже ушло с последним вводом, поэтому
 * повторной правки не будет. Если окно само забрало фокус (автофокус), поле не трогаем.
 */
export function useBlurOnOverlayOpen<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const overlayOpen = useOverlayOpen();

  useEffect(() => {
    const el = ref.current;

    if (overlayOpen && el && document.activeElement === el) {
      el.blur();
    }
  }, [overlayOpen]);

  return ref;
}
