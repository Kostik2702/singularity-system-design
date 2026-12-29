import { useEffect, useRef } from 'react';
import { isOverlayOpen } from '../../../canvas';
import type { ShortcutAction } from '../../../common/types/features/editor/shortcuts';
import { SHORTCUT_ACTION } from '../../../common/constants/features/shortcut-action';
import { DOM_EVENT } from '../../../common/constants/shared/dom-event';

/** A field where the system owns the keys: its own undo and redo, text selection. */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }

  if (target.closest('input, textarea, select') !== null) {
    return true;
  }

  const editable = target.closest('[contenteditable]');

  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

const PHYSICAL_LETTERS: Record<string, string> = { KeyZ: 'z', KeyS: 's', KeyA: 'a', KeyY: 'y' };

/** The Latin letter of the key; a layout with other letters (ru, uk) is read by the physical key. */
function letterOf(event: KeyboardEvent): string | null {
  if (/^[a-z]$/i.test(event.key)) {
    return event.key.toLowerCase();
  }

  if (!/^\p{L}$/u.test(event.key)) {
    return null;
  }

  return PHYSICAL_LETTERS[event.code] ?? null;
}

/**
 * The physical key first (a layout with other letters says something else in `key`); the sign as well,
 * for a layout that has it on another key (German `+`).
 */
function zoomKeyOf(
  event: KeyboardEvent,
):
  | typeof SHORTCUT_ACTION.zoomIn
  | typeof SHORTCUT_ACTION.zoomOut
  | typeof SHORTCUT_ACTION.zoomReset
  | null {
  if (event.code === 'Equal' || event.code === 'NumpadAdd') {
    return SHORTCUT_ACTION.zoomIn;
  }

  if (event.code === 'Minus' || event.code === 'NumpadSubtract') {
    return SHORTCUT_ACTION.zoomOut;
  }

  if (event.code === 'Digit0' || event.code === 'Numpad0') {
    return SHORTCUT_ACTION.zoomReset;
  }

  if (event.key === '+' || event.key === '=') {
    return SHORTCUT_ACTION.zoomIn;
  }

  if (event.key === '-') {
    return SHORTCUT_ACTION.zoomOut;
  }

  return null;
}

/**
 * Ctrl/Cmd with =, +, − or 0: the keys of the page's own zoom, whatever the focus is on. Shift is part
 * of '+' on many layouts, but not of the others.
 */
function zoomActionOf(
  event: KeyboardEvent,
):
  | typeof SHORTCUT_ACTION.zoomIn
  | typeof SHORTCUT_ACTION.zoomOut
  | typeof SHORTCUT_ACTION.zoomReset
  | null {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) {
    return null;
  }

  const zoom = zoomKeyOf(event);

  if (zoom === SHORTCUT_ACTION.zoomIn) {
    return zoom;
  }

  return event.shiftKey ? null : zoom;
}

/**
 * Ctrl/Cmd with Z (Shift or not) or Y outside a field, under a modal window: the sheet leaves them alone,
 * but the browser would undo the field behind the window and write that back into the model.
 */
function nativeHistoryUnderOverlay(event: KeyboardEvent): boolean {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) {
    return false;
  }

  const letter = letterOf(event);

  if (letter !== 'z' && letter !== 'y') {
    return false;
  }

  return !isEditable(event.target) && isOverlayOpen();
}

/**
 * Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z and Ctrl+Y redo, Ctrl/Cmd+S save, Ctrl/Cmd+A select all,
 * Ctrl/Cmd+= / − / 0 zoom, Shift+1 fit. Save is always the editor's, in a field too; everything else
 * is left to the system while the focus is in a field, and does not touch the sheet under a modal window.
 */
export function shortcutFor(event: KeyboardEvent): ShortcutAction | null {
  if (event.altKey) {
    return null;
  }

  const withCommandKey = event.ctrlKey || event.metaKey;
  const letter = withCommandKey ? letterOf(event) : null;

  if (letter === 's') {
    return event.shiftKey ? null : SHORTCUT_ACTION.save;
  }

  const isFit = !withCommandKey && event.shiftKey && event.code === 'Digit1';

  if (!withCommandKey && !isFit) {
    return null;
  }

  if (isEditable(event.target) || isOverlayOpen()) {
    return null;
  }

  if (isFit) {
    return SHORTCUT_ACTION.zoomFit;
  }

  if (letter === 'z') {
    return event.shiftKey ? SHORTCUT_ACTION.redo : SHORTCUT_ACTION.undo;
  }

  // Cmd+Y is not redo: it is Ctrl+Y that every platform knows
  if (letter === 'y') {
    return event.ctrlKey && !event.metaKey && !event.shiftKey ? SHORTCUT_ACTION.redo : null;
  }

  if (letter === 'a') {
    return event.shiftKey ? null : SHORTCUT_ACTION.selectAll;
  }

  if (letter !== null) {
    return null;
  }

  return zoomActionOf(event);
}

/**
 * Listens on the window while mounted; a handled key has its default action cancelled. So are the zoom
 * keys that are not handled (in a field, under a dialog): the page itself must not zoom. A native
 * undo or redo aimed at a field other than the focused one is cancelled. An action without a handler is
 * not the screen's (the contracts view has no sheet to zoom or select): its keys are left to the system.
 */
export function useEditorShortcuts(handlers: Partial<Record<ShortcutAction, () => void>>) {
  const latest = useRef(handlers);

  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = shortcutFor(event);

      if (action === null) {
        // the browser and the webview zoom the whole page with these keys, in a field and under a dialog too
        if (zoomActionOf(event) !== null || nativeHistoryUnderOverlay(event)) {
          event.preventDefault();
        }

        return;
      }

      const handler = latest.current[action];

      if (handler === undefined) {
        return;
      }

      event.preventDefault();
      handler();
    };

    // The browser's undo stack is one for the whole document, and a history step aims at the field where
    // the step was made, not at the focused one; it would move the focus there and write that field to the model.
    const onBeforeInput = (event: InputEvent) => {
      if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') {
        return;
      }

      if (event.target !== document.activeElement) {
        event.preventDefault();
      }
    };

    window.addEventListener(DOM_EVENT.keydown, onKeyDown);
    document.addEventListener(DOM_EVENT.beforeinput, onBeforeInput, true);

    return () => {
      window.removeEventListener(DOM_EVENT.keydown, onKeyDown);
      document.removeEventListener(DOM_EVENT.beforeinput, onBeforeInput, true);
    };
  }, []);
}
