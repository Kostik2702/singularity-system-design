/** A value of a file still to be walked in the search for the key of a mark, with the way back to the top. */
export interface MarkSearchEntry {
  value: unknown;
  key: PropertyKey;
  /** The entry of the object that holds the value; null for the file itself. */
  parent: MarkSearchEntry | null;
}
