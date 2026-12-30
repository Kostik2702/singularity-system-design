import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { EditorStore } from '@/common/types/editor/store';
import type {
  AnnouncementAction,
  Announcer,
  HistoryStepNotice,
} from '@/common/types/features/contracts/announcer';

/** Undo and redo are for screen readers only; a new `id` makes the same text a new step. */
export function useStepsHeard(
  said: HistoryStepNotice | null | undefined,
  announceQuietly: Announcer['announceQuietly'],
): void {
  const heard = useRef(said?.id);

  useEffect(() => {
    if (!said || said.id === heard.current) {
      return;
    }

    heard.current = said.id;
    announceQuietly(said.text);
  }, [said, announceQuietly]);
}

/**
 * "Undo" shows only while the named step is the last one; a dismissed announcement does not
 * come back with a redo. Subscribes by hand, so that nothing redraws before that.
 */
export function useStandingAction(
  store: EditorStore,
  action: AnnouncementAction | undefined,
  dismiss: () => void,
): void {
  useLayoutEffect(() => {
    const isStillValid = action?.isStillValid;

    if (isStillValid === undefined) {
      return;
    }

    const check = () => {
      if (!isStillValid()) {
        dismiss();
      }
    };

    check();

    return store.subscribe(check);
  }, [store, action, dismiss]);
}

/**
 * The button reports the lost focus, and `refocus` runs after that same commit,
 * when the list already shows the result of the action.
 */
export function useLostFocus(
  refocus: (lost: AnnouncementAction) => void,
): (lost: AnnouncementAction) => void {
  const pending = useRef<AnnouncementAction | null>(null);
  const run = useEffectEvent(refocus);

  useLayoutEffect(() => {
    const lost = pending.current;

    if (lost === null) {
      return;
    }

    pending.current = null;
    run(lost);
  });

  return useCallback((lost) => {
    pending.current = lost;
  }, []);
}
