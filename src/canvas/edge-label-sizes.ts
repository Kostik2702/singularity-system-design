import { useSyncExternalStore } from 'react';
import type { EdgeLabelHeights } from '@/common/types/canvas/edge-label-sizes';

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

// one set of heights per sheet: the sheet of the picture is drawn beside the one being edited, with the same ids
const sheets = new WeakMap<object, EdgeLabelHeights>();

/** The heights of the sheet that `owner` (an object that lives as long as the sheet does) stands for. */
export function labelHeightsOf(owner: object): EdgeLabelHeights {
  let kept = sheets.get(owner);

  if (kept === undefined) {
    kept = createLabelHeights();
    sheets.set(owner, kept);
  }

  return kept;
}

function nothing() {
  return () => {};
}

function none() {
  return '';
}

/**
 * The heights of the names of `members` (see `EdgeLabelHeights.read`), drawn again when one of them changes.
 * Without `members` it is `''` and nothing is subscribed.
 */
export function useLabelHeights(
  heights: EdgeLabelHeights,
  members: readonly string[] | undefined,
): string {
  return useSyncExternalStore(
    members === undefined ? nothing : heights.subscribe,
    members === undefined ? none : () => heights.read(members),
  );
}

/** The numbers of a string `useLabelHeights` gave. */
export function parseHeights(read: string): number[] {
  return read === '' ? [] : read.split(',').map(Number);
}
