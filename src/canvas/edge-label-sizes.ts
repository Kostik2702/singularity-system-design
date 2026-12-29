import { useSyncExternalStore } from 'react';

/**
 * The measured heights of the names of the edges of one sheet, by edge id (SSD-355): the names of the
 * edges of a pair are put apart by how high each is, and a name of several lines is higher than one of
 * one line. The name measures itself (`EdgeLabel`) and the edge reports it here; only the edges that
 * share their two nodes with others read it, so an edge alone does not subscribe to anything.
 */
export interface LabelHeights {
  /** Keeps the height; tells the readers only when it is not the one already kept. */
  set(id: string, height: number): void;
  drop(id: string): void;
  /** The heights of `ids`, in that order, as one string: 0 for a name not measured. Equal when nothing changed. */
  read(ids: readonly string[]): string;
  subscribe(listener: () => void): () => void;
}

function createLabelHeights(): LabelHeights {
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
const sheets = new WeakMap<object, LabelHeights>();

/** The heights of the sheet that `owner` (an object that lives as long as the sheet does) stands for. */
export function labelHeightsOf(owner: object): LabelHeights {
  let kept = sheets.get(owner);

  if (kept === undefined) {
    kept = createLabelHeights();
    sheets.set(owner, kept);
  }

  return kept;
}

const nothing = () => () => {};
const none = () => '';

/**
 * The heights of the names of `members` (see `LabelHeights.read`), drawn again when one of them changes.
 * Without `members` it is `''` and nothing is subscribed.
 */
export function useLabelHeights(
  heights: LabelHeights,
  members: readonly string[] | undefined,
): string {
  return useSyncExternalStore(
    members === undefined ? nothing : heights.subscribe,
    members === undefined ? none : () => heights.read(members),
  );
}

/** The numbers of a string `useLabelHeights` gave. */
export const parseHeights = (read: string): number[] =>
  read === '' ? [] : read.split(',').map(Number);
