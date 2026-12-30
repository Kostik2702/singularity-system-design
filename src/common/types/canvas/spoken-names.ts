/**
 * What a screen reader is told of the objects of the sheet. The converters keep what they made, so
 * this must keep its identity while the language stays: the sheet makes one per `t`, which changes
 * only with the language, and makes the converters anew when it changes (`spokenNames`).
 */
export interface SpokenNames {
  node(name: string): string;
  /** `name` is the edge's own name; an edge without one is told by its ends alone. */
  edge(name: string | undefined, source: string, target: string): string;
}

/** The names of the nodes at the two ends of an edge. */
export interface EdgeEndNames {
  source: string;
  target: string;
}
