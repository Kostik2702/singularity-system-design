import type { SessionContractsOptions, SessionContractsParts } from './session-contracts';

export interface LazySessionContractsContext {
  readonly options: SessionContractsOptions;
  /**
   * The `import()` under way or done; null before the first call and after a chunk that did not
   * come.
   */
  loading: Promise<SessionContractsParts> | null;
  loaded: SessionContractsParts | null;
  /** `enter` came and `leave` did not: a `leave` during the loading cancels the entry. */
  isWanted: boolean;
  /** The entry that waits for the code: an `enter` meanwhile gets the same promise. */
  entering: Promise<void> | null;
}
