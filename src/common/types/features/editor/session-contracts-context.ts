import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  ContractsBase,
  ContractsSeen,
  ContractsWriteOptions,
} from '@/common/types/storage/contracts';
import type { AsideCopy, MadeCopy, SessionContractsOptions } from './session-contracts';

/** What the contracts part of a session keeps between calls, beside what it was given. */
export interface SessionContractsContext extends Readonly<SessionContractsOptions> {
  /** What lay on disk when the document was loaded; `ours` after a write of it (3.2.5, item 3). */
  base: ContractsBase;
  /** The contracts file the last load read, so the one a block speaks of: "Start over" is about it (G-51). */
  told: string | undefined;
  /** The token of the load that may still settle; null when none runs or it was cancelled. */
  active: number | null;
  loading: Promise<void> | null;
  /** "Start over" is writing: nothing else starts a load meanwhile. */
  starting: boolean;
  /** Between `enter` and `leave`: a document that arrives after the user went back is not installed. */
  inView: boolean;
  /** `withContracts` calls that wait for the load or are running: `leave` does not cancel a load they wait on. */
  loaders: number;
  /** A `leave` found the document unsettled: release it as soon as the store says the part is settled. */
  releaseWhenSettled: boolean;
  unwatch: (() => void) | null;
  /**
   * The copy made by a write of C (or "Start over") that then failed before C itself was written: the repeat
   * reuses it instead of making another (the owner's decision 2026-12-19); the message waits for the write that passes.
   */
  pendingAside: AsideCopy | null;
  /**
   * Null until the session sees contracts of an edge it does not have, in its file. From then on the last text of the
   * file it read or wrote: the base after a write stays `unsure`, so every write looks at the file first (SSD-893).
   */
  watched: ContractsSeen | null;
}

/** What the writes of C ask and tell of the file, by the edges the session has had. */
export type ContractsWriteWatch = Pick<ContractsWriteOptions, 'known' | 'onFile'>;

/** What "Start over" left on disk: the copy its call made and the document that lies there now. */
export interface LandedStartOver {
  made: MadeCopy;
  doc: ContractsFile;
  /** The call was run once more: the file is read before the next write. */
  isRepeated: boolean;
}
