import { useEffect, useRef } from 'react';

export type ShortcutAction = 'undo' | 'redo' | 'save';

/** A field where the system owns the keys: its own undo and redo, text selection. */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select') !== null) return true;
  const editable = target.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

/**
 * A modal window or another overlay covers the sheet (the same test as the delete keys of the
 * canvas, which this layer may not import): its keys are not the editor's, wherever the focus is.
 */
function isOverlayOpen(): boolean {
  return (
    document.querySelector(
      '[role="dialog"], [aria-modal="true"], body > [aria-hidden="true"], body > [inert]',
    ) !== null
  );
}

/** The Latin letter of the key; a layout with other letters (ru, uk) is read by the physical key. */
function letterOf(event: KeyboardEvent): string | null {
  if (/^[a-z]$/i.test(event.key)) return event.key.toLowerCase();
  if (!/^\p{L}$/u.test(event.key)) return null;
  if (event.code === 'KeyZ') return 'z';
  if (event.code === 'KeyS') return 's';
  return null;
}

/**
 * Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z redo, Ctrl/Cmd+S save. Save is always the editor's, in a field
 * too; undo and redo are left to the system while the focus is in a field, and do not touch the sheet under a modal window.
 */
export function shortcutFor(event: KeyboardEvent): ShortcutAction | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const letter = letterOf(event);
  if (letter === 's') return event.shiftKey ? null : 'save';
  if (letter !== 'z' || isEditable(event.target) || isOverlayOpen()) return null;
  return event.shiftKey ? 'redo' : 'undo';
}

/** Listens on the window while `enabled`; a handled key has its default action cancelled. */
export function useEditorShortcuts(handlers: Record<ShortcutAction, () => void>, enabled: boolean) {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const action = shortcutFor(event);
      if (action === null) return;
      event.preventDefault();
      latest.current[action]();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
