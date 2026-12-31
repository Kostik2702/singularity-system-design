import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import type { AsideCopy, MadeCopy, SessionContractsOptions } from './session-contracts';

export interface SessionContractsContext extends Readonly<SessionContractsOptions> {
  /**
   * What the window knows of the file: set by a load that entered the view and by each write,
   * `absent` once the document is released.
   */
  base: ContractsBase;
  /**
   * The contracts file the last load read, so the one a block speaks of: "Start over" is about it.
   */
  told: string | undefined;
  /** Token of the load that may still settle; null when none runs or it was cancelled. */
  active: number | null;
  loading: Promise<void> | null;
  /** "Start over" is writing: nothing else starts a load meanwhile. */
  isStartingOver: boolean;
  /**
   * Between `enter` and `leave`: a document that arrives after the user went back is not installed.
   */
  isInView: boolean;
  /**
   * `withContracts` calls waiting for the load or running: `leave` does not cancel a load they wait
   * on.
   */
  loaders: number;
  /** A `leave` found the document unsettled: release it once the store says the part is settled. */
  shouldReleaseWhenSettled: boolean;
  unwatch: (() => void) | null;
  /**
   * The copy of a write or "Start over" that then failed: the repeat reuses it instead of making
   * another, and the message waits for the write that passes.
   */
  pendingAside: AsideCopy | null;
}

/** What "Start over" left on disk: the copy its call made and the document there now. */
export interface LandedStartOver {
  made: MadeCopy;
  doc: ContractsFile;
}
