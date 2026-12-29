/** What one walk of a value of a command remembers. */
export interface JsonWalk {
  /** The objects on the way to the value: one met again is a cycle. */
  open: Set<object>;
  /** The levels of those already walked: a shared object is walked once. */
  heights: Map<object, number>;
}

/** Where a value stands in the walk. */
export interface JsonPlace {
  /** The key a refusal names; a member of a list is under the key of the list. */
  key: string;
  /** The key of the contract or of the command the value is under; null for a whole contract, which is under no key. */
  top: string | null;
  /** The level the value stands at. */
  depth: number;
}
