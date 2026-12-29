import type { ReleaseWait } from '@/common/types/features/editor/release-wait';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';

/** How long a write waits for a pressed pointer to be released; a release that never comes must not hold the screen. */
const POINTER_WAIT_MS = 1000;

/** How long after the latest press, release or key a window may come up: the second click of a double one is over. */
const INPUT_QUIET_MS = 350;

/**
 * Whether a pointer button is down, as the document sees it. A name field that loses focus to a press
 * starts its write at once; if the write ended and the open schema changed before the button is released,
 * the screen would be rebuilt under the pointer and the browser would never send the `click` (SSD-382).
 */
export const pointer = {
  watching: false,
  pressed: false,
  /** Until the end of the task of the press: a blur in it is caused by the press, a later one is not. */
  fresh: false,
  presses: 0,
  /** What the latest press hit: its first button, another one pressed meanwhile is not told apart. */
  target: null as Element | null,
  /** The pointer of the latest press. */
  id: undefined as number | undefined,
  /** A native drag (a type from the palette) is under way. */
  dragging: false,
  /** The presses seen when it began: its end is not the release of a later one. */
  dragPress: 0,
  /** When the latest press, release or key came. */
  at: 0,
  /** The waits for the release, each with the timer of its limit. */
  waiters: new Map<() => void, ReturnType<typeof setTimeout>>(),
};

/** Presses that began something: a way out of the project chosen before one is off (SSD-949, FR-10). */
let begun = 0;

export function somethingBegun(): void {
  begun += 1;
}

export function countBegun(): number {
  return begun;
}

/** No button is down, nothing is dragged, and the latest input is a while ago (FR-16). */
export function pointerIdle(): boolean {
  return !pointer.pressed && !pointer.dragging && Date.now() - pointer.at >= INPUT_QUIET_MS;
}

/** A button of the pointer is down, whenever it was pressed (SSD-905). */
export function pointerPressed(): boolean {
  return pointer.pressed;
}

/** A drag is under way, or a button pressed after the `presses`-th press is still down. */
export function pressedSince(presses: number): boolean {
  return pointer.pressed && (pointer.dragging || pointer.presses !== presses);
}

/** A button pressed on the sheet is down: what it drags or connects is not in the document yet. */
export function isHeldOnSheet(): boolean {
  return pointer.pressed && Boolean(pointer.target?.closest?.('.react-flow'));
}

export function isHeldOnHeader(): boolean {
  return pointer.pressed && Boolean(pointer.target?.closest?.('[data-top-bar]'));
}

/**
 * Settles when the press that caused the running blur is released: at once if there is none, else at the
 * release, or after `POINTER_WAIT_MS` when the pointer did not move. A press that is left from an earlier
 * task (its release never came: a context menu took it) is not the cause of a write started by Enter, Tab or
 * any key: those never wait. `isAny`: the press under way, whenever it began. A native drag has no limit, nor has
 * `isEndless`: a move without a button ends it when the release got lost.
 */
export function pointerReleased({ isAny, isEndless }: ReleaseWait = {}): Promise<void> {
  if (!pointer.pressed || !(isAny || pointer.fresh)) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      pointer.waiters.delete(wake);
      resolve();
    };

    // a release that never came (outside the window): do not take the next press for this one
    const limit = () => {
      pointer.pressed = false;
      wake();
    };

    const timer = setTimeout(limit, pointer.dragging ? undefined : POINTER_WAIT_MS);

    pointer.waiters.set(wake, timer);

    if (pointer.dragging || isEndless) {
      clearTimeout(timer);
    }
  });
}

/** Waits out a drag under way and the presses made after the `presses`-th one (SSD-878). */
export async function laterPressesReleased(presses: number): Promise<void> {
  while (pressedSince(presses)) {
    await pointerReleased({ isAny: true });
  }
}

/** Runs `run` now, or once the press under way is let go (SSD-878): what `run` changes would move what is pressed. */
export function whenReleased(run: () => void): void {
  if (!pointer.pressed || !pointer.fresh) {
    run();
  } else {
    void pointerReleased().then(run);
  }
}

export function watchPointer() {
  if (pointer.watching || typeof document === 'undefined') {
    return;
  }

  pointer.watching = true;
  document.addEventListener(DOM_EVENT.pointerdown, handlePress, true);
  document.addEventListener(DOM_EVENT.mousedown, handlePress, true);
  document.addEventListener(DOM_EVENT.pointerup, handleButtonUp, true);
  document.addEventListener(DOM_EVENT.mouseup, handleButtonUp, true);
  // a native drag cancels its pointer at once and goes on: its end is `dragend` (SSD-878)
  document.addEventListener(DOM_EVENT.pointercancel, handleCancel, true);

  for (const type of [DOM_EVENT.dragstart, DOM_EVENT.dragend, DOM_EVENT.drop]) {
    document.addEventListener(type, handleDrag, true);
  }

  document.addEventListener(DOM_EVENT.pointermove, handleMove, true);
  // A key after the press means a blur that follows is the key's, not the press's (the timer 0 may be 13-30 ms away).
  document.addEventListener(DOM_EVENT.keydown, handleKey, true);
}

function handlePress(event: Event) {
  if (event.type === DOM_EVENT.pointerdown) {
    pointer.id = (event as PointerEvent).pointerId;
  }

  if (!pointer.pressed || event.type === DOM_EVENT.pointerdown) {
    pointer.target = event.target as Element | null;
  }

  pointer.pressed = true;
  pointer.fresh = true;
  pointer.at = Date.now();
  pointer.presses += 1;
  const press = pointer.presses;

  setTimeout(() => {
    if (pointer.presses === press) {
      pointer.fresh = false;
    }
  }, 0);
}

function releasePointer() {
  pointer.pressed = false;
  pointer.at = Date.now();

  for (const wake of [...pointer.waiters.keys()]) {
    wake();
  }
}

// The click follows the release in the same task: a later task is after it.
// ... unless a newer press came meanwhile: that release is not its release.
function releaseAfterTask() {
  const press = pointer.presses;

  setTimeout(() => {
    if (pointer.presses === press) {
      releasePointer();
    }
  }, 0);
}

function handleButtonUp(event: Event) {
  // another button of the same mouse is still down: it is one press
  if (!(event as MouseEvent).buttons) {
    releaseAfterTask();
  }
}

function handleCancel() {
  if (!pointer.dragging) {
    releasePointer();
  }
}

function handleDrag(event: Event) {
  pointer.dragging = event.type === DOM_EVENT.dragstart;

  if (pointer.dragging) {
    // the button is down, whatever the limit said meanwhile, and the waits under way lose their limit
    pointer.pressed = true;
    pointer.dragPress = pointer.presses;

    for (const limit of pointer.waiters.values()) {
      clearTimeout(limit);
    }
  } else if (event.type === DOM_EVENT.dragend && pointer.presses === pointer.dragPress) {
    releaseAfterTask();
  }
}

function handleMove(event: PointerEvent) {
  // a move without a button: the end of a drag got lost, and its press with it
  if (!event.buttons && pointer.dragging) {
    pointer.dragging = false;
    releaseAfterTask();

    return;
  }

  if (!pointer.pressed) {
    return;
  }

  // a drag reaches the model at its release only: the waits under way lose their limit (SSD-876)
  if (event.buttons) {
    for (const limit of pointer.waiters.values()) {
      clearTimeout(limit);
    }
  }
  // no button and no release seen: it got lost
  else if (event.pointerId === pointer.id) {
    handleButtonUp(event);
  }
}

function handleKey() {
  pointer.fresh = false;
  pointer.at = Date.now();
}
