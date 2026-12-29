import { useEffect } from 'react';
import type {
  DraftFlushReason,
  DraftFlushRequest,
} from '../../common/types/features/contracts/draft-flush';
import { DRAFT_FLUSH_REQUEST } from '../../common/constants/features/draft-flush-request';
import { DOM_EVENT } from '../../common/constants/shared/dom-event';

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
  if (reason === DRAFT_FLUSH_REQUEST.hold || reason === DRAFT_FLUSH_REQUEST.release) {
    held = reason === DRAFT_FLUSH_REQUEST.hold;

    return;
  }

  for (const flush of [...flushers]) {
    flush(reason);
  }
}

function isSaveShortcut(event: KeyboardEvent): boolean {
  const hasCommandKey = event.ctrlKey || event.metaKey;

  if (!hasCommandKey || event.altKey || event.shiftKey) {
    return false;
  }

  return event.code === 'KeyS' || event.key.toLowerCase() === 's';
}

/**
 * Ctrl/Cmd+S и закрытие страницы слушаются на окне в фазе перехвата: слушатель редактора (сохранение читает
 * модель) стоит на всплытии и видит уже зафиксированное имя.
 */
export function useDraftFlushTriggers(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isSaveShortcut(event)) {
        flushContractDrafts(DRAFT_FLUSH_REQUEST.save);
      }
    };

    const onBeforeUnload = () => flushContractDrafts(DRAFT_FLUSH_REQUEST.leave);

    window.addEventListener(DOM_EVENT.keydown, onKeyDown, true);
    window.addEventListener(DOM_EVENT.beforeunload, onBeforeUnload, true);

    return () => {
      window.removeEventListener(DOM_EVENT.keydown, onKeyDown, true);
      window.removeEventListener(DOM_EVENT.beforeunload, onBeforeUnload, true);
    };
  }, []);
}
