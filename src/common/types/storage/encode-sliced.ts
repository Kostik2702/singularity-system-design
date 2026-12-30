export interface EncodeSlicedOptions {
  /** The main thread is given back once a slice has run this long (default 8 ms, as `serializeContractsSliced`). */
  sliceMs?: number;
  yieldToMain?: () => Promise<void>;
  /** Test seams: the size of a piece and the length above which the text is cut at all. */
  chunkChars?: number;
  slicedAboveChars?: number;
}

export interface KeyedTaskQueue {
  <Value>(key: string, task: () => Promise<Value>): Promise<Value>;
  /**
   * Resolves (never rejects) when every task of the key called before now has finished, failed or not; `undefined`
   * when the key is idle, so a caller can skip the wait and keep its turn.
   */
  settled(key: string): Promise<void> | undefined;
}
