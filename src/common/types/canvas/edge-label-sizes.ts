/**
 * Measured heights of edge names, by edge id, to set apart the names of a pair. Only edges that share
 * their two nodes with others read it, so an edge alone does not subscribe.
 * See docs/code/core-types.md.
 */
export interface EdgeLabelHeights {
  /** Keeps the height; tells the readers only when it is not the one already kept. */
  set(id: string, height: number): void;
  drop(id: string): void;
  /** The heights of `ids`, in that order, as one string: 0 for a name not measured. Equal when nothing changed. */
  read(ids: readonly string[]): string;
  subscribe(listener: () => void): () => void;
}
