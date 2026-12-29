import { useEffect } from 'react';

/**
 * Черновик «Имя»/«Канал» сообщения очереди (Н-2 B, FR-98), когда поле уходит без blur:
 * `save` - Ctrl/Cmd+S (уход с поля без перехода: группа 1 - фиксация, группа больше 1 - вопрос «Переименовать?»);
 * `leave` - закрытие окна (переход: группа 1 - фиксация, группа больше 1 - в документ не попадает, «Вернуть»).
 */
export type DraftFlushReason = 'save' | 'leave';

/** `hold` / `release` - окно спрашивает о закрытии: пока вопрос открыт, черновик группы больше 1 остаётся в поле. */
export type DraftFlushRequest = DraftFlushReason | 'hold' | 'release';

const flushers = new Set<(reason: DraftFlushReason) => void>();
let held = false;

/**
 * Вопрос о закрытии окна забирает фокус у поля: без этого уход с поля открыл бы «Переименовать?», а клик по
 * «Отмена» вернул бы набранное (FR-98: набранное при группе больше 1 пропадает только вместе с закрытым окном).
 */
export function draftsHeld(): boolean {
  return held;
}

export function registerDraftFlusher(flush: (reason: DraftFlushReason) => void): () => void {
  flushers.add(flush);

  return () => {
    flushers.delete(flush);
  };
}

export function flushContractDrafts(reason: DraftFlushRequest): void {
  if (reason === 'hold' || reason === 'release') {
    held = reason === 'hold';

    return;
  }

  for (const flush of [...flushers]) {
    flush(reason);
  }
}

/**
 * Ctrl/Cmd+S и закрытие страницы слушаются на окне в фазе перехвата: слушатель редактора (сохранение читает
 * модель) стоит на всплытии и видит уже зафиксированное имя.
 */
export function useDraftFlushTriggers(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
        return;
      }

      if (event.code === 'KeyS' || event.key.toLowerCase() === 's') {
        flushContractDrafts('save');
      }
    };

    const onBeforeUnload = () => flushContractDrafts('leave');

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('beforeunload', onBeforeUnload, true);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('beforeunload', onBeforeUnload, true);
    };
  }, []);
}
