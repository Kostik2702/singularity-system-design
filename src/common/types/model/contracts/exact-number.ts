export interface MarkSearchEntry {
  value: unknown;
  key: PropertyKey;
  /** The entry of the object that holds the value; null for the file itself. */
  parent: MarkSearchEntry | null;
}
