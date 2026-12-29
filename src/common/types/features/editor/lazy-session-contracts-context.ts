import type { SessionContractsOptions, SessionContractsParts } from './session-contracts';

/** What the lazy front of the contracts part keeps between calls. */
export interface LazySessionContractsContext {
  readonly options: SessionContractsOptions;
  /** The `import()` under way or done; null before the first call and after a chunk that did not come. */
  loading: Promise<SessionContractsParts> | null;
  loaded: SessionContractsParts | null;
  /** `enter` came and `leave` did not: a `leave` that comes while the code is still loading cancels the entry. */
  wanted: boolean;
  /** The entry that waits for the code: an `enter` that comes meanwhile is the same promise, as while loading. */
  entering: Promise<void> | null;
}
