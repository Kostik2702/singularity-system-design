/**
 * The measured heights of the names of the edges of one sheet, by edge id (SSD-355): the names of the
 * edges of a pair are put apart by how high each is, and a name of several lines is higher than one of
 * one line. The name measures itself (`EdgeLabel`) and the edge reports it here; only the edges that
 * share their two nodes with others read it, so an edge alone does not subscribe to anything.
 */
export interface EdgeLabelHeights {
  /** Keeps the height; tells the readers only when it is not the one already kept. */
  set(id: string, height: number): void;
  drop(id: string): void;
  /** The heights of `ids`, in that order, as one string: 0 for a name not measured. Equal when nothing changed. */
  read(ids: readonly string[]): string;
  subscribe(listener: () => void): () => void;
}
