import { useEffect } from 'react';
import type {
  DraftFlushReason,
  DraftFlushRequest,
} from '@/common/types/features/contracts/edit/draft-flush';
import { DRAFT_FLUSH_REQUEST } from '@/common/constants/features/contracts/draft-flush-request';
import { DOM_EVENT } from '@/common/constants/shared/dom-event';

const flushers = new Set<(reason: DraftFlushReason) => void>();
let isHeld = false;

/**
 * The window close question takes focus away. Without this hold, leaving the field would ask
 * to rename, and the click on Cancel would then revert the draft.
 */
export function hasHeldDrafts(): boolean {
  return isHeld;
}

export function registerDraftFlusher(flush: (reason: DraftFlushReason) => void): () => void {
  flushers.add(flush);

  return () => {
    flushers.delete(flush);
  };
}

export function flushContractDrafts(reason: DraftFlushRequest): void {
  if (reason === DRAFT_FLUSH_REQUEST.hold || reason === DRAFT_FLUSH_REQUEST.release) {
    isHeld = reason === DRAFT_FLUSH_REQUEST.hold;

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
 * Listens in the capture phase: the editor's save listener reads the model on bubbling,
 * so by then the typed name is already written.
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
