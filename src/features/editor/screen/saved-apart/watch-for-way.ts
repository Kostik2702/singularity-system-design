import { isOverlayOpen } from '@/canvas';
import { PERSISTENCE_STATUS } from '@/common/constants/editor/persistence-status';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { SavedApartWatch } from '@/common/types/features/editor/screen/saved-apart';
import { isPointerIdle } from '@/features/editor/screen/project-session';

/** A waiting window comes within 500 ms of its way being clear. */
const LOOK_MS = 50;

function isTyping(): boolean {
  return Boolean(
    document.activeElement?.closest(
      'textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]), [contenteditable]:not([contenteditable="false"])',
    ),
  );
}

function isHindered(model: EditorSession, id: string): boolean {
  const status = model.session?.schemaId === id ? model.session.persistence.status : undefined;
  // The write of this very schema goes on, or it failed: its contracts may still be on their way
  const isWriteUnsettled =
    status === PERSISTENCE_STATUS.saving || status === PERSISTENCE_STATUS.error;

  if (isWriteUnsettled || model.isBusy || model.isClosing) {
    return true;
  }

  return !isPointerIdle() || isTyping() || isOverlayOpen();
}

/** Returns what stops the waiting. */
export function watchForWay({ latest, id, storage, lacksContracts, show }: SavedApartWatch) {
  let isLooking = false;
  let isCancelled = false;
  const timer = setInterval(() => {
    if (isLooking || isHindered(latest.current, id)) {
      return;
    }

    isLooking = true;

    void lacksContracts(storage, latest.current.project, id).then((isLacking) => {
      isLooking = false;

      // The hindrance may have come while the disk was read
      if (isCancelled || isHindered(latest.current, id)) {
        return;
      }

      const active = document.activeElement;

      show({
        id,
        isMissingContracts: isLacking,
        opener: active instanceof HTMLElement ? active : null,
      });
    });
  }, LOOK_MS);

  return () => {
    isCancelled = true;
    clearInterval(timer);
  };
}
