/** Which release of the pointer is waited for, and for how long. */
export interface ReleaseWait {
  /** The press under way, whenever it began. */
  isAny?: boolean;
  /** No limit: a move without a button ends the wait when the release got lost. */
  isEndless?: boolean;
}
