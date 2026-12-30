import { useEffect, useRef } from 'react';
import { isOverlayOpen } from '@/canvas';
import type { ShortcutAction, ZoomAction } from '@/common/types/features/editor/screen/shortcuts';
import { SHORTCUT_ACTION } from '@/common/constants/features/editor/shortcut-action';
import { DOM_SELECTOR } from '@/common/constants/shared/dom-selector';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';

/** In such a field the system owns the keys: its own undo, redo and text selection. */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }

  if (target.closest('input, textarea, select') !== null) {
    return true;
  }

  const editable = target.closest(DOM_SELECTOR.editable);

  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

const PHYSICAL_LETTERS: Record<string, string> = { KeyZ: 'z', KeyS: 's', KeyA: 'a', KeyY: 'y' };

/** A layout with other letters (ru, uk) is read by the physical key. */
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
 * The physical key first (other layouts say something else in `key`); the sign too, for a layout
 * that has it on another key (German `+`).
 */
function zoomKeyOf(event: KeyboardEvent): ZoomAction | null {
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
 * The keys of the page's own zoom, whatever has the focus. Shift is part of '+' on many layouts,
 * but not on others.
 */
function zoomActionOf(event: KeyboardEvent): ZoomAction | null {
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
 * The sheet leaves these keys alone under a modal window, but the browser would undo the field
 * behind the window and write that back into the model.
 */
function isNativeHistoryUnderOverlay(event: KeyboardEvent): boolean {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) {
    return false;
  }

  const letter = letterOf(event);

  if (letter !== 'z' && letter !== 'y') {
    return false;
  }

  return !isEditable(event.target) && isOverlayOpen();
}

function isSheetOutOfReach(event: KeyboardEvent): boolean {
  return isEditable(event.target) || isOverlayOpen();
}

function plainShortcutFor(event: KeyboardEvent): ShortcutAction | null {
  const isFit = event.shiftKey && event.code === 'Digit1';

  if (!isFit || isSheetOutOfReach(event)) {
    return null;
  }

  return SHORTCUT_ACTION.zoomFit;
}

function letterShortcutFor(event: KeyboardEvent, letter: string): ShortcutAction | null {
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

  return null;
}

function commandShortcutFor(event: KeyboardEvent): ShortcutAction | null {
  const letter = letterOf(event);

  if (letter === 's') {
    return event.shiftKey ? null : SHORTCUT_ACTION.save;
  }

  if (isSheetOutOfReach(event)) {
    return null;
  }

  return letter === null ? zoomActionOf(event) : letterShortcutFor(event, letter);
}

/**
 * Save is always the editor's, in a field too. The rest is left to the system in a field and does
 * not touch the sheet under a modal window.
 */
export function shortcutFor(event: KeyboardEvent): ShortcutAction | null {
  if (event.altKey) {
    return null;
  }

  const hasCommandKey = event.ctrlKey || event.metaKey;

  return hasCommandKey ? commandShortcutFor(event) : plainShortcutFor(event);
}

/**
 * A handled key and the zoom keys lose their default action: the page must not zoom. An action
 * without a handler is not this screen's, so its keys are left to the system.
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
        // The browser and the webview zoom the whole page with these keys, in a field and under a
        // dialog too
        if (zoomActionOf(event) !== null || isNativeHistoryUnderOverlay(event)) {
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

    // The browser has one undo stack per document: a history step aims at the field where it was
    // made, not the focused one, moves focus there and writes that field to the model.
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
