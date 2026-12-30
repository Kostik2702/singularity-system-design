import type {
  ContractListPlace,
  ContractListPlaces,
  FocusTarget,
  HeldListRow,
  ReturnedRows,
  ReturnScroll,
} from '@/common/types/features/contracts/focus';
import { FOCUS_TARGET } from '@/common/constants/features/contracts/focus-target';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';
import { boxOf, rowsOf, visibleArea } from './list-places';
import { findTarget } from './targets';

// A `rowKeyOf` key by place, "edge#index", has no "/" before "#".
// In "edge/id" a "#" is part of the id.
const BY_PLACE = /^[^/]*#\d+$/;
const SETTLE_FRAMES = 10;
const STILL_FRAMES = 3;
const BY_HAND = [
  DOM_EVENT.wheel,
  DOM_EVENT.touchstart,
  DOM_EVENT.pointerdown,
  DOM_EVENT.keydown,
] as const;

/** A removed row does not count: a second record with the same id may take over its key. */
function rowNowOf(
  [key, , order]: ContractListPlace,
  { rows, shown, target }: ReturnedRows,
): HTMLElement | undefined {
  if (target.kind === FOCUS_TARGET.rowAt) {
    if (key === target.key) {
      return undefined;
    }

    // Keys by place shift after a removal, so such a row is found by its order.
    if (BY_PLACE.test(key)) {
      return order === target.at ? undefined : rows[order - Number(order > target.at)];
    }
  }

  return shown.get(key);
}

function findHeldRow(
  root: HTMLElement,
  places: ContractListPlaces | null,
  target: FocusTarget,
): HeldListRow | undefined {
  const rows = rowsOf(root);
  const shown = new Map(rows.map((row) => [row.dataset['rowKey'], row]));

  for (const place of places?.rows ?? []) {
    const element = rowNowOf(place, { rows, shown, target });

    if (element !== undefined) {
      return { element, top: place[1] };
    }
  }

  return undefined;
}

function applyScroll({ root, focused, held, isPartEnough }: ReturnScroll): void {
  if (held === undefined) {
    root.scrollTop = 0;
  } else {
    root.scrollTop += boxOf(held.element).top - root.getBoundingClientRect().top - held.top;
  }

  if (focused === null) {
    return;
  }

  const box = boxOf(focused);
  const area = visibleArea(root);

  if (isPartEnough && box.bottom > area.top && box.top < area.bottom) {
    return;
  }

  if (box.top < area.top) {
    root.scrollTop += box.top - area.top;
  } else if (box.bottom > area.bottom) {
    root.scrollTop += Math.min(box.bottom - area.bottom, box.top - area.top);
  }
}

function correctScroll(scroll: ReturnScroll): void {
  const was = scroll.root.scrollTop;

  applyScroll(scroll);
  scroll.still = Math.abs(scroll.root.scrollTop - was) < 1 ? scroll.still + 1 : 0;
  scroll.frames += 1;
}

function canSettleMore({ frames, still }: ReturnScroll): boolean {
  return frames < SETTLE_FRAMES && still < STILL_FRAMES;
}

/**
 * Rows get their real height only after the scroll, and WebKit does not anchor it,
 * so the scroll is corrected frame by frame until the reader takes over.
 */
function keepPlace(scroll: ReturnScroll): () => void {
  function stop(): void {
    cancelAnimationFrame(scroll.frame);

    for (const type of BY_HAND) {
      document.removeEventListener(type, stop, true);
    }
  }

  function settle(): void {
    if (scroll.held?.element.isConnected === false) {
      stop();

      return;
    }

    correctScroll(scroll);

    if (canSettleMore(scroll)) {
      scroll.frame = requestAnimationFrame(settle);
    } else {
      stop();
    }
  }

  applyScroll(scroll);

  for (const type of BY_HAND) {
    document.addEventListener(type, stop, true);
  }

  scroll.frame = requestAnimationFrame(settle);

  return stop;
}

/** Puts the list back as it was left; returns a stop function. See docs/code/contracts-view.md */
export function returnToList(
  root: HTMLElement,
  places: ContractListPlaces | null,
  target: FocusTarget,
): () => void {
  const focused = findTarget(root, target);

  focused?.focus({ preventScroll: true });
  const held = findHeldRow(root, places, target);
  // The row just left may stay partly visible: it stays where it was.
  // A row that took the place of a removed one has to be whole.
  const isPartEnough =
    target.kind !== FOCUS_TARGET.rowAt &&
    places?.left !== undefined &&
    focused?.dataset['rowKey'] === places.left;

  return keepPlace({ root, focused, held, isPartEnough, frame: 0, frames: 0, still: 0 });
}
