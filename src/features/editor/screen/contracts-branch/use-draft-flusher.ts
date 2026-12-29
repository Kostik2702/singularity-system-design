import { useEffect } from 'react';
import { DRAFT_FLUSH_REQUEST } from '../../../../common/constants/features/draft-flush-request';
import type { EditorSession } from '../../../../common/types/features/editor/editor-session';

// The window is going away while a name or channel of a queue message is half typed (FR-98): the guard of the
// window puts the draft into the document first. The feature is taken by `import()`, see
// `lazy-screen.ts` (in the cache by now), and the hook lives as long as the view does.
export function useDraftFlusher(unsavedWork: EditorSession['unsavedWork']) {
  useEffect(() => {
    let isMounted = true;
    let release: (() => void) | null = null;

    // A chunk that failed to load leaves no flusher: there is no draft in a feature that never started.
    void import('../../../contracts')
      .then((module) => {
        release = () => module.flushContractDrafts(DRAFT_FLUSH_REQUEST.release);

        if (isMounted) {
          unsavedWork.setDraftFlusher((request) => module.flushContractDrafts(request));
        }
      })
      .catch(() => undefined);

    return () => {
      isMounted = false;
      // a hold that the unmounted view can no longer be released from would stay on for the next one
      release?.();
      unsavedWork.setDraftFlusher(null);
    };
  }, [unsavedWork]);
}
