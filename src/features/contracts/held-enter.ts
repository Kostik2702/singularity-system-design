import { useLayoutEffect } from 'react';

/**
 * Одно удержание Enter - одно действие (SSD-830): автоповтор действует только на элемент, который был в фокусе, когда
 * клавишу нажали. Элемент, а не `focusin`: переставляя строки, React сам возвращает фокус на ту же кнопку. Слушатели
 * стоят на документе в фазе перехвата: объявление, путь и всплывающие списки лежат вне вида, а чужой автоповтор
 * остановлен здесь и до React и Radix не доходит.
 */
let pressedOn: EventTarget | null = null; // `null`: начала нажатия вид не видел
let down = false;
let shown = false;

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return;
  down = true;
  if (!event.repeat) {
    pressedOn = event.target;
    if (!shown) release(); // новое нажатие после ухода из вида: отпускание страница не получила
  } else if (!event.isComposing && event.target !== pressedOn) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function onKeyUp(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return;
  down = false;
  if (!shown) release();
}

function release(): void {
  document.removeEventListener('keydown', onKeyDown, true);
  document.removeEventListener('keyup', onKeyUp, true);
  pressedOn = null;
  down = false;
}

/** Правило действует, пока вид на экране, а после ухода с зажатым Enter - до отпускания клавиши. */
export function useHeldEnterGuard(): void {
  useLayoutEffect(() => {
    shown = true;
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    return () => {
      shown = false;
      if (!down) release();
    };
  }, []);
}
