import type {
  ContractListPlace,
  ContractListPlaces,
  FocusTarget,
  HeldListRow,
  ReturnedRows,
  ReturnScroll,
} from '../../../common/types/features/contracts/focus';
import { FOCUS_TARGET } from '../../../common/constants/features/focus-target';
import { DOM_EVENT } from '../../../common/constants/shared/dom-event';
import { boxOf, rowsOf, visibleArea } from './list-places';
import { findTarget } from './targets';

// Ключ «связь#место» (`rowKeyOf`): до «#» нет «/», иначе это «связь/id», где «#» - часть id.
const BY_PLACE = /^[^/]*#\d+$/;
const SETTLE_FRAMES = 10;
const STILL_FRAMES = 3;
const BY_HAND = [
  DOM_EVENT.wheel,
  DOM_EVENT.touchstart,
  DOM_EVENT.pointerdown,
  DOM_EVENT.keydown,
] as const;

/** The element on screen that stands for a remembered row. */
function rowNowOf(
  [key, , order]: ContractListPlace,
  { rows, shown, target }: ReturnedRows,
): HTMLElement | undefined {
  if (target.k === FOCUS_TARGET.rowAt) {
    if (key === target.key) {
      return undefined;
    }

    if (BY_PLACE.test(key)) {
      return order === target.at ? undefined : rows[order - Number(order > target.at)];
    }
  }

  return shown.get(key);
}

/** The first remembered row that is still in the list. */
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

/** Puts the held row back where it stood, then shows the focused element. */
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

/** One more correction, counted: how many there were and how many of them moved nothing. */
function correctScroll(scroll: ReturnScroll): void {
  const was = scroll.root.scrollTop;

  applyScroll(scroll);
  scroll.still = Math.abs(scroll.root.scrollTop - was) < 1 ? scroll.still + 1 : 0;
  scroll.frames += 1;
}

function canSettleMore({ frames, still }: ReturnScroll): boolean {
  return frames < SETTLE_FRAMES && still < STILL_FRAMES;
}

/** Corrects the scroll now and on the next frames, until it rests or the reader takes over. */
function keepPlace(scroll: ReturnScroll): () => void {
  function stop(): void {
    cancelAnimationFrame(scroll.frame);

    for (const type of BY_HAND) {
      document.removeEventListener(type, stop, true);
    }
  }

  function settle(): void {
    // строка ушла из списка: держать нечего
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

/**
 * Возврат к списку: запомненная строка встаёт на своё место, а цель фокуса, которой не видно, сдвигает список ровно
 * настолько, чтобы стать видной. Соседние строки получают настоящую высоту уже после прокрутки, а WebKit место сам не
 * держит: поправка повторяется по кадрам, пока человек не взялся за список сам. Возвращает остановку.
 * После удаления удалённая строка (`target.key`) не в счёт: её ключ может достаться второй записи с тем же id. Ключ
 * «связь#место» сдвигается, такая строка ищется по порядку; остальные - по ключу.
 */
export function returnToList(
  root: HTMLElement,
  places: ContractListPlaces | null,
  target: FocusTarget,
): () => void {
  const focused = findTarget(root, target);

  focused?.focus({ preventScroll: true });
  const held = findHeldRow(root, places, target);
  // строке, с которой ушли, хватает и части на виду: она остаётся на своём месте
  // на месте удалённой стоит другая строка: она нужна целиком
  const isPartEnough =
    target.k !== FOCUS_TARGET.rowAt &&
    places?.left !== undefined &&
    focused?.dataset['rowKey'] === places.left;

  return keepPlace({ root, focused, held, isPartEnough, frame: 0, frames: 0, still: 0 });
}
