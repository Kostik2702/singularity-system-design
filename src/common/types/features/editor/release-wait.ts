export interface ReleaseWait {
  /** The release of the press under way, whenever it began. */
  isAny?: boolean;
  /** No time limit: a move without a button ends the wait when the release got lost. */
  isEndless?: boolean;
}
