import { useSyncExternalStore } from 'react';
import type { EdgeLabelHeights } from '@/common/types/canvas/edge/edge-label-sizes';

function createLabelHeights(): EdgeLabelHeights {
  const heights = new Map<string, number>();
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());

  return {
    set(id, height) {
      if (heights.get(id) === height) {
        return;
      }

      heights.set(id, height);
      tell();
    },
    drop(id) {
      if (heights.delete(id)) {
        tell();
      }
    },
    read: (ids) => ids.map((id) => heights.get(id) ?? 0).join(','),
    subscribe(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}

// One set of heights per sheet: the sheet of the picture is drawn beside the one being edited, with the same ids
const sheets = new WeakMap<object, EdgeLabelHeights>();

/** `owner` is an object that lives as long as the sheet does. */
export function labelHeightsOf(owner: object): EdgeLabelHeights {
  let kept = sheets.get(owner);

  if (kept === undefined) {
    kept = createLabelHeights();
    sheets.set(owner, kept);
  }

  return kept;
}

function subscribeNothing() {
  return () => {};
}

function none() {
  return '';
}

/** Without `members` it is `''` and nothing is subscribed. */
export function useLabelHeights(
  heights: EdgeLabelHeights,
  members: readonly string[] | undefined,
): string {
  return useSyncExternalStore(
    members === undefined ? subscribeNothing : heights.subscribe,
    members === undefined ? none : () => heights.read(members),
  );
}

export function parseHeights(read: string): number[] {
  return read === '' ? [] : read.split(',').map(Number);
}
