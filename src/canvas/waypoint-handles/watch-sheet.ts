import { DOM_EVENT } from '../../common/constants/shared/dom-event';
import { POINTER_TYPE } from '../../common/constants/shared/pointer-type';
import type {
  SheetPress,
  SheetWatch,
  SheetWatchState,
} from '../../common/types/canvas/waypoint-handles';

/**
 * What a drag asks of the sheet, from the press on a handle until no button but the left one is down,
 * or until something is pressed after the drag.
 *
 * The other buttons are not the sheet's meanwhile: the middle one does not pan it, the secondary one
 * opens no menu, and a press made during the drag does nothing until it is up, which can be after the
 * drag (Windows opens its menu at that release).
 *
 * The pointer events that go past the handle are given to `stray`. Chromium drops the pointer capture
 * when another button is released, and no `setPointerCapture` takes it again before the next press:
 * from then on the events go to what is under the pointer.
 *
 * Heard on the sheet's own element in the capture phase: d3-zoom listens for `mousedown` inside it, and
 * React, on the root, comes too late.
 *
 * A press after the drag takes the listeners off before it gets to the sheet, whatever pointer it is of.
 * So does a press during the drag, which ends it: the first press of this pointer, or of another mouse
 * or pen (the releases of a pen can all be lost, and its next contact has a new id). Not of a finger.
 */
export function watchSheet(
  { sheet, handle }: SheetPress,
  { pointerId, buttons }: Pick<globalThis.PointerEvent, 'pointerId' | 'buttons'>,
  stray: (event: globalThis.PointerEvent) => void,
): SheetWatch {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const state: SheetWatchState = {
    handle,
    pointerId,
    stray,
    remove: () => listeners.abort(),
    held: buttons,
    changed: 0,
    isOver: false,
  };
  const onPointer = (event: Event) => handlePointer(state, event as globalThis.PointerEvent);

  for (const type of [
    DOM_EVENT.pointerdown,
    DOM_EVENT.pointermove,
    DOM_EVENT.pointerup,
    DOM_EVENT.pointercancel,
  ]) {
    sheet.addEventListener(type, onPointer, options);
  }

  sheet.addEventListener(DOM_EVENT.mousedown, handleMouseDown, options);
  sheet.addEventListener(DOM_EVENT.contextmenu, (event) => event.preventDefault(), options);

  return { remove: state.remove, end: () => endWatch(state, sheet) };
}

function removeWhenFree({ isOver, held, changed, remove }: SheetWatchState): void {
  if (!isOver || (held & ~1) !== 0) {
    return;
  }

  // the menu of a release of the secondary button comes after its events, in the same task
  if (changed === 2) {
    setTimeout(remove);
  } else {
    remove();
  }
}

function handlePointer(state: SheetWatchState, pointer: globalThis.PointerEvent): void {
  const isOwn = pointer.pointerId === state.pointerId;

  if (pointer.type === DOM_EVENT.pointerdown) {
    // a finger (a palm by the pen) that comes down during the drag changes nothing
    if (!isOwn && !state.isOver && pointer.pointerType === POINTER_TYPE.touch) {
      return;
    }

    state.remove();
    state.stray(pointer);

    return;
  }

  if (!isOwn) {
    return;
  }

  state.held = pointer.buttons;
  state.changed = pointer.button;

  if (!state.handle.contains(pointer.target as Node)) {
    state.stray(pointer);
  }

  removeWhenFree(state);
}

/** A press of any button but the left one does nothing to the sheet while it is watched. */
function handleMouseDown(event: Event): void {
  if ((event as globalThis.MouseEvent).button === 0) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
}

/** The drag is over: the buttons that are still down stay held until they are up. */
function endWatch(state: SheetWatchState, sheet: Element): void {
  state.isOver = true;

  // a sheet that is gone has nothing left to be kept from
  if (sheet.isConnected) {
    removeWhenFree(state);
  } else {
    state.remove();
  }
}
