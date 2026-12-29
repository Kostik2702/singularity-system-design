import { useLayoutEffect } from 'react';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { DOM_EVENT } from '../../common/constants/shared/dom-event';

/**
 * Одно удержание Enter или пробела - одно действие (SSD-830, SSD-921): автоповтор действует только на элемент, который
 * был в фокусе, когда клавишу нажали. Элемент, а не `focusin`: переставляя строки, React сам возвращает фокус на ту же
 * кнопку. Слушатели стоят на документе в фазе перехвата: объявление, путь и всплывающие списки лежат вне вида, а чужой
 * автоповтор остановлен здесь и до React и Radix не доходит. Пробел у кнопки нажимает на отпускании: без повтора на
 * новом элементе там нет и щелчка.
 */
let pressedOn: EventTarget | null = null; // `null`: начала нажатия правило не видело
const down = new Set<string>();
/** Сколько экранов держит правило: экран проекта и вид «Контракты». */
let holders = 0;

function onKey(event: KeyboardEvent): void {
  const { key } = event;

  if (key !== KEYBOARD_KEY.enter && key !== KEYBOARD_KEY.space) {
    return;
  }

  if (event.type === DOM_EVENT.keyup) {
    down.delete(key);

    if (!holders && !down.size) {
      release();
    }

    return;
  }

  if (!event.repeat) {
    pressedOn = event.target;

    if (!holders) {
      // новое нажатие после ухода с экрана: отпускание страница не получила
      return release();
    }
  } else if (!event.isComposing && event.target !== pressedOn) {
    event.preventDefault();
    event.stopPropagation();
  }

  down.add(key);
}

function release(): void {
  document.removeEventListener(DOM_EVENT.keydown, onKey, true);
  document.removeEventListener(DOM_EVENT.keyup, onKey, true);
  pressedOn = null;
  down.clear();
}

/** Правило действует, пока есть держатель, а после ухода последнего с зажатой клавишей - до отпускания. */
export function useHeldKeyGuard(): void {
  useLayoutEffect(() => {
    holders += 1;
    // тот же слушатель второй раз не добавляется
    document.addEventListener(DOM_EVENT.keydown, onKey, true);
    document.addEventListener(DOM_EVENT.keyup, onKey, true);

    return () => {
      holders -= 1;

      if (!holders && !down.size) {
        release();
      }
    };
  }, []);
}
