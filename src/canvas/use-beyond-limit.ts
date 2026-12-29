import { useCallback, useSyncExternalStore } from 'react';
import type { EditorStore } from '../common/types/editor/store';
import { bendDragged, subscribeBendDrag } from './bend-drag';
import { countBeyondLimit } from './sheet-limit';

/** The number of each store as of its last finished edit. */
const settled = new WeakMap<EditorStore, number>();

function settledCount(store: EditorStore): number {
  if (!bendDragged()) {
    settled.set(store, countBeyondLimit(store.getState().schema));
  }

  return settled.get(store) ?? 0;
}

/**
 * `countBeyondLimit` of the store's schema as of the last finished edit: while a bend is dragged the number
 * stands, or a bar that shows it would come or go and move the sheet from under the pointer (SSD-910).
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
