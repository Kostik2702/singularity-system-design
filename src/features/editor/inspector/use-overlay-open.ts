import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { isOverlayOpen } from '@/canvas';

// One observer for all fields: `getSnapshot` runs on every render of every field, and walking the
// document there would cost dozens of `querySelector` per typed character.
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
 * Fields are readOnly under a window: native undo is shared by the document, so Ctrl/Cmd+Z in an
 * empty field of the window would undo a field behind it. readOnly keeps focus and draft.
 */
export function useOverlayOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => false,
  );
}

/**
 * A focused field blurs when a window opens. Its value is already in the model, so nothing is
 * edited twice. A window that took the focus itself (autofocus) is left alone.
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
