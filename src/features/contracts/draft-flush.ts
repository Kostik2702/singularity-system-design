import { useEffect } from 'react';

/**
 * Черновик «Имя»/«Канал» сообщения очереди (Н-2 B, FR-98), когда поле уходит без blur:
 * `save` - Ctrl/Cmd+S (уход с поля без перехода: группа 1 - фиксация, группа больше 1 - вопрос «Переименовать?»);
 * `leave` - закрытие окна (переход: группа 1 - фиксация, группа больше 1 - «Вернуть»).
 */
export type DraftFlushReason = 'save' | 'leave';

const flushers = new Set<(reason: DraftFlushReason) => void>();

export function registerDraftFlusher(flush: (reason: DraftFlushReason) => void): () => void {
  flushers.add(flush);
  return () => {
    flushers.delete(flush);
  };
}

export function flushContractDrafts(reason: DraftFlushReason): void {
  for (const flush of [...flushers]) flush(reason);
}

/**
 * Ctrl/Cmd+S и закрытие страницы слушаются на окне в фазе перехвата: слушатель редактора (сохранение читает
 * модель) стоит на всплытии и видит уже зафиксированное имя.
 */
export function useDraftFlushTriggers(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.code === 'KeyS' || event.key.toLowerCase() === 's') flushContractDrafts('save');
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
