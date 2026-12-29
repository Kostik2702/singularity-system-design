import type { ValueOf } from '../common/types/shared/value-of';
import type { Point } from '../common/types/canvas/point';
import { TEXT_FIELD_STATE } from '../common/constants/app/text-field-state';
import { DOM_EVENT } from '../common/constants/shared/dom-event';

// The system menu of the built app holds "Reload", which starts the page over and drops unsaved work (SSD-840).
// The menu stays only where the engine puts no such item: in an editable text field and on selected text.

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);

/**
 * The text field `target` is in: `editable`, `locked` (read-only or disabled), or null when it is in none.
 * The one rule for the system menu and for dropped text (SSD-845).
 */
export function textFieldAt(target: EventTarget | null): ValueOf<typeof TEXT_FIELD_STATE> | null {
  if (!(target instanceof Element)) {
    return null;
  }

  // The field goes first: a selection inside a field is not seen as page text.
  const field = target.closest('input, textarea');

  if (field instanceof HTMLTextAreaElement || isTextInput(field)) {
    return field.readOnly || field.matches(':disabled')
      ? TEXT_FIELD_STATE.locked
      : TEXT_FIELD_STATE.editable;
  }

  const editable = target.closest('[contenteditable]');

  return editable && editable.getAttribute('contenteditable') !== 'false'
    ? TEXT_FIELD_STATE.editable
    : null;
}

/** Whether the right click (or the menu key) at `x`, `y` on `target` may open the system menu. In doubt: no. */
export function allowsSystemMenu(target: EventTarget | null, x: number, y: number): boolean {
  const field = textFieldAt(target);

  // A read-only or disabled field never has the menu, selected text in it or not.
  if (field) {
    return field === TEXT_FIELD_STATE.editable;
  }

  return isOnSelectedText(x, y);
}

function isTextInput(field: Element | null): field is HTMLInputElement {
  return field instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(field.type);
}

/** The top element at the point holds selected text itself, and the point is on that text. */
function isOnSelectedText(x: number, y: number): boolean {
  const selection = document.getSelection();

  if (!selection || selection.isCollapsed) {
    return false;
  }

  const top = document.elementFromPoint(x, y);

  // Button captions and text that cannot be selected do not count, though a range may span them.
  if (!top || top.closest('button, [role="button"]')) {
    return false;
  }

  const style = getComputedStyle(top);

  if (style.userSelect === 'none' || style.getPropertyValue('-webkit-user-select') === 'none') {
    return false;
  }

  const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));

  return Array.from(top.childNodes).some(
    (node) => node instanceof Text && ranges.some((range) => isOnRange(node, range, { x, y })),
  );
}

/** Whether the point is on the part of `node` that `range` covers. */
function isOnRange(node: Text, range: Range, { x, y }: Point): boolean {
  if (!range.intersectsNode(node)) {
    return false;
  }

  const part = document.createRange();

  part.setStart(node, node === range.startContainer ? range.startOffset : 0);
  part.setEnd(node, node === range.endContainer ? range.endOffset : node.length);

  if (part.collapsed) {
    return false;
  }

  return Array.from(part.getClientRects()).some((rect) => isInside(rect, x, y));
}

/** The edges count as inside. */
function isInside(rect: DOMRect, x: number, y: number): boolean {
  const isWithinWidth = x >= rect.left && x <= rect.right;

  return isWithinWidth && y >= rect.top && y <= rect.bottom;
}

function blockSystemMenu(event: MouseEvent): void {
  if (!allowsSystemMenu(event.target, event.clientX, event.clientY)) {
    event.preventDefault();
  }
}

/**
 * One listener for the whole life of the page, in the capture phase of `window`: no screen, dialog or handler
 * that stops the event can get around it. A second call adds nothing.
 */
export function installSystemMenuGuard(): void {
  window.addEventListener(DOM_EVENT.contextmenu, blockSystemMenu, true);
}
