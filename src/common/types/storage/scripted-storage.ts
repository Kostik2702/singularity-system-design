/** A string matches every path that starts with it; a function decides by itself. */
export type PathMatch = string | ((path: string) => boolean);

/** Which calls of an operation fail, and how; by default the next one, whatever its path. */
export interface FailureScript {
  match?: PathMatch;
  times?: number;
  error?: Error;
  /** The inner call is made and the call rejects all the same: a write that lands and reports a failure. */
  isAfterInner?: boolean;
}
