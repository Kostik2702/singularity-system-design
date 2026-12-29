import { isOverlayOpen } from '../../../../canvas';
import { PERSISTENCE_STATUS } from '../../../../common/constants/editor/persistence-status';
import type { EditorSession } from '../../../../common/types/features/editor/editor-session';
import type { SavedApartWatch } from '../../../../common/types/features/editor/saved-apart';
import { pointerIdle } from '../project-session';

/** How often a waiting window looks whether its way is clear: it comes within 500 ms (NFR-3). */
const LOOK_MS = 50;

/** The focus is where text is typed. */
function isTyping(): boolean {
  return !!document.activeElement?.closest(
    'textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]), [contenteditable]:not([contenteditable="false"])',
  );
}

/** FR-16: what a window about the schema `id` waits for. */
function isHindered(model: EditorSession, id: string): boolean {
  const status = model.session?.schemaId === id ? model.session.persistence.status : undefined;
  // the write of this very schema goes on, or it failed: its contracts may still be on their way (G-54)
  const isWriteUnsettled =
    status === PERSISTENCE_STATUS.saving || status === PERSISTENCE_STATUS.error;

  if (isWriteUnsettled || model.busy || model.closing) {
    return true;
  }

  return !pointerIdle() || isTyping() || isOverlayOpen();
}

/** Shows the window about the schema once nothing is in its way; returns how to stop waiting. */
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

      // the hindrance may have come while the disk was read
      if (isCancelled || isHindered(latest.current, id)) {
        return;
      }

      const active = document.activeElement;

      show({ id, lacks: isLacking, opener: active instanceof HTMLElement ? active : null });
    });
  }, LOOK_MS);

  return () => {
    isCancelled = true;
    clearInterval(timer);
  };
}
