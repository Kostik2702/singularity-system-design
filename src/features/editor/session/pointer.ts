import type { ReleaseWait } from '@/common/types/features/editor/session/release-wait';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import { DOM_SELECTOR } from '@/common/constants/shared/dom-selector';

/** A release that never comes must not hold the screen. */
const POINTER_WAIT_MS = 1000;

/** After this long the second click of a double one is over, and a window may come up. */
const INPUT_QUIET_MS = 350;

/**
 * A name field blurred by a press starts its write at once. A schema change before the release
 * would rebuild the screen under the pointer, and the browser would send no `click`.
 */
export const pointer = {
  isWatching: false,
  isPressed: false,
  /**
   * Until the end of the task of the press: a blur in it is caused by the press, a later one is
   * not.
   */
  isFresh: false,
  presses: 0,
  /** The first button hit; another one pressed meanwhile is not told apart. */
  target: null as Element | null,
  id: undefined as number | undefined,
  /** A native drag (a type from the palette) is under way. */
  isDragging: false,
  /** The presses seen when it began: its end is not the release of a later one. */
  dragPress: 0,
  /** When the latest press, release or key came. */
  at: 0,
  waiters: new Map<() => void, ReturnType<typeof setTimeout>>(),
};

/** A way out of the project chosen before such a press is off. */
let begun = 0;

export function somethingBegun(): void {
  begun += 1;
}

export function countBegun(): number {
  return begun;
}

export function isPointerIdle(): boolean {
  return !pointer.isPressed && !pointer.isDragging && Date.now() - pointer.at >= INPUT_QUIET_MS;
}

/** A press of any age counts. */
export function isPointerPressed(): boolean {
  return pointer.isPressed;
}

export function hasPressedSince(presses: number): boolean {
  return pointer.isPressed && (pointer.isDragging || pointer.presses !== presses);
}

/** What it drags or connects is not in the document yet. */
export function isHeldOnSheet(): boolean {
  return pointer.isPressed && Boolean(pointer.target?.closest?.(DOM_SELECTOR.sheet));
}

export function isHeldOnHeader(): boolean {
  return pointer.isPressed && Boolean(pointer.target?.closest?.('[data-top-bar]'));
}

/**
 * A write started by a key never waits, unless `isAny`: the press under way, whenever it began. A
 * native drag has no limit, nor has `isEndless`. See docs/code/editing-session.md.
 */
export function pointerReleased({ isAny, isEndless }: ReleaseWait = {}): Promise<void> {
  if (!pointer.isPressed || !(isAny || pointer.isFresh)) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      pointer.waiters.delete(wake);
      resolve();
    };

    // A release that never came (outside the window): do not take the next press for this one
    const limit = () => {
      pointer.isPressed = false;
      wake();
    };

    const timer = setTimeout(limit, pointer.isDragging ? undefined : POINTER_WAIT_MS);

    pointer.waiters.set(wake, timer);

    if (pointer.isDragging || isEndless) {
      clearTimeout(timer);
    }
  });
}

export async function laterPressesReleased(presses: number): Promise<void> {
  while (hasPressedSince(presses)) {
    await pointerReleased({ isAny: true });
  }
}

/** What `run` changes would move what is pressed. */
export function whenReleased(run: () => void): void {
  if (!pointer.isPressed || !pointer.isFresh) {
    run();
  } else {
    void pointerReleased().then(run);
  }
}

export function watchPointer() {
  if (pointer.isWatching || typeof document === 'undefined') {
    return;
  }

  pointer.isWatching = true;
  document.addEventListener(DOM_EVENT.pointerdown, handlePress, true);
  document.addEventListener(DOM_EVENT.mousedown, handlePress, true);
  document.addEventListener(DOM_EVENT.pointerup, handleButtonUp, true);
  document.addEventListener(DOM_EVENT.mouseup, handleButtonUp, true);
  // A native drag cancels its pointer at once and goes on: its end is `dragend`
  document.addEventListener(DOM_EVENT.pointercancel, handleCancel, true);

  for (const type of [DOM_EVENT.dragstart, DOM_EVENT.dragend, DOM_EVENT.drop]) {
    document.addEventListener(type, handleDrag, true);
  }

  document.addEventListener(DOM_EVENT.pointermove, handleMove, true);
  // A key after the press means a blur that follows is the key's, not the press's (the timer 0 may
  // be 13-30 ms away).
  document.addEventListener(DOM_EVENT.keydown, handleKey, true);
}

function handlePress(event: Event) {
  if (event.type === DOM_EVENT.pointerdown) {
    pointer.id = (event as PointerEvent).pointerId;
  }

  if (!pointer.isPressed || event.type === DOM_EVENT.pointerdown) {
    pointer.target = event.target as Element | null;
  }

  pointer.isPressed = true;
  pointer.isFresh = true;
  pointer.at = Date.now();
  pointer.presses += 1;
  const press = pointer.presses;

  setTimeout(() => {
    if (pointer.presses === press) {
      pointer.isFresh = false;
    }
  }, 0);
}

function releasePointer() {
  pointer.isPressed = false;
  pointer.at = Date.now();

  for (const wake of [...pointer.waiters.keys()]) {
    wake();
  }
}

// The click follows the release in the same task, so a later task is after it. Unless a newer press
// came meanwhile: that release is not its release.
function releaseAfterTask() {
  const press = pointer.presses;

  setTimeout(() => {
    if (pointer.presses === press) {
      releasePointer();
    }
  }, 0);
}

function handleButtonUp(event: Event) {
  // Another button of the same mouse is still down: it is one press
  if (!(event as MouseEvent).buttons) {
    releaseAfterTask();
  }
}

function handleCancel() {
  if (!pointer.isDragging) {
    releasePointer();
  }
}

function handleDrag(event: Event) {
  pointer.isDragging = event.type === DOM_EVENT.dragstart;

  if (pointer.isDragging) {
    // The button is down, whatever the limit said meanwhile, and the waits under way lose their
    // limit
    pointer.isPressed = true;
    pointer.dragPress = pointer.presses;

    for (const limit of pointer.waiters.values()) {
      clearTimeout(limit);
    }
  } else if (event.type === DOM_EVENT.dragend && pointer.presses === pointer.dragPress) {
    releaseAfterTask();
  }
}

function handleMove(event: PointerEvent) {
  // A move without a button: the end of a drag got lost, and its press with it
  if (!event.buttons && pointer.isDragging) {
    pointer.isDragging = false;
    releaseAfterTask();

    return;
  }

  if (!pointer.isPressed) {
    return;
  }

  // A drag reaches the model at its release only: the waits under way lose their limit
  if (event.buttons) {
    for (const limit of pointer.waiters.values()) {
      clearTimeout(limit);
    }
  }
  // No button and no release seen: it got lost
  else if (event.pointerId === pointer.id) {
    handleButtonUp(event);
  }
}

function handleKey() {
  pointer.isFresh = false;
  pointer.at = Date.now();
}
