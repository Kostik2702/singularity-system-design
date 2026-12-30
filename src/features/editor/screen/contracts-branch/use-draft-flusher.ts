import { useEffect } from 'react';
import { DRAFT_FLUSH_REQUEST } from '@/common/constants/features/contracts/draft-flush-request';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';

// A half-typed name of a queue message must reach the document before the window goes away. See
// docs/code/editor-state.md.
export function useDraftFlusher(unsavedWork: EditorSession['unsavedWork']) {
  useEffect(() => {
    let isMounted = true;
    let release: (() => void) | null = null;

    // A chunk that failed to load leaves no flusher: there is no draft in a feature that never
    // started.
    void import('@/features/contracts')
      .then((module) => {
        release = () => module.flushContractDrafts(DRAFT_FLUSH_REQUEST.release);

        if (isMounted) {
          unsavedWork.setDraftFlusher((request) => module.flushContractDrafts(request));
        }
      })
      .catch(() => undefined);

    return () => {
      isMounted = false;
      // A hold that the unmounted view can no longer be released from would stay on for the next
      // one
      release?.();
      unsavedWork.setDraftFlusher(null);
    };
  }, [unsavedWork]);
}
