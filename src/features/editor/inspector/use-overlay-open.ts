import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { isOverlayOpen } from '@/canvas';

// One observer for all fields: `getSnapshot` runs on every render of every field, and walking the
// document there would cost dozens of `querySelector` per typed character.
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;
let open = false;

function onMutation(): void {
  const isNextOpen = isOverlayOpen();

  if (isNextOpen === open) {
    return;
  }

  open = isNextOpen;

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
export function useIsOverlayOpen(): boolean {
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
export function useBlurOnOverlayOpen<Target extends HTMLElement>(): RefObject<Target | null> {
  const ref = useRef<Target | null>(null);
  const isUnderOverlay = useIsOverlayOpen();

  useEffect(() => {
    const element = ref.current;

    if (isUnderOverlay && element && document.activeElement === element) {
      element.blur();
    }
  }, [isUnderOverlay]);

  return ref;
}
