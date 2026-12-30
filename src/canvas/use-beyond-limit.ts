import { useCallback, useSyncExternalStore } from 'react';
import type { EditorStore } from '@/common/types/editor/store';
import { isBendDragged, subscribeBendDrag } from './waypoints/bend-drag';
import { countBeyondLimit } from './sheet-limit';

/** The number of each store as of its last finished edit. */
const settled = new WeakMap<EditorStore, number>();

function settledCount(store: EditorStore): number {
  if (!isBendDragged()) {
    settled.set(store, countBeyondLimit(store.getState().schema));
  }

  return settled.get(store) ?? 0;
}

/**
 * As of the last finished edit: a bar that showed the number would otherwise come or go while a bend is
 * dragged and move the sheet from under the pointer.
 */
export function useBeyondLimit(store: EditorStore): number {
  const subscribe = useCallback(
    (listener: () => void) => {
      const offStore = store.subscribe(listener);
      const offDrag = subscribeBendDrag(listener);

      return () => {
        offStore();
        offDrag();
      };
    },
    [store],
  );

  return useSyncExternalStore(subscribe, () => settledCount(store));
}
