export interface MarkSearchEntry {
  value: unknown;
  key: PropertyKey;
  /** The entry of the object that holds the value; null for the file itself. */
  parent: MarkSearchEntry | null;
}

/** What one pass over a JSON text gives. */
export interface ScannedJsonText {
  /** The text with the marks of the numbers a JS number cannot hold. */
  marked: string;
  /** Key-value pairs the text writes, a repeated key counted each time. */
  pairCount: number;
}
