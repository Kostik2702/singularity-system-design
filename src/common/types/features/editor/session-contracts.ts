import type { ContractsStartOverResult } from '@/common/types/features/contracts/contracts-screen';
import type { ContractsPhase, EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { AsideMarks, ContractsWriteFailure } from '@/common/types/storage/contracts';
import type { ProjectError, ProjectResult } from '@/common/types/storage/project';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACTS_ASIDE_CAUSE } from '@/common/constants/features/contracts-aside-cause';
import type { ProjectWriteQueue } from './project-write-queue';

/** The contracts of the open schema as the session lends them to the screen: read only when asked for (NFR-23). */
export interface SessionContracts {
  /** Entering the view: unloaded | blocked → loading → ready | blocked. While loading — the same load. */
  enter(): Promise<void>;
  /**
   * Back to the schema: while loading the load is cancelled (С-22); when ready the document is released,
   * but only if `persistence.contractsSettled()`: the store does not see a write that has not finished, and
   * a release over it would leave the disk with a state that was undone since. A leave that finds the part
   * unsettled arms the release for the moment it settles (the write ended well, NFR-22b), unless the user
   * entered again meanwhile; a write that failed leaves the document held and the arming standing. What the
   * store itself refuses to release (a step of the contracts is left) stays until the next `leave`.
   */
  leave(): void;
  /** Reads again after a block. */
  retry(): Promise<void>;
  /**
   * "Start over" for a blocked phase: the copy of the present file and an empty one are written through the
   * queue of the project, then the phase is `ready` with an empty document (outside the history). The result
   * is `{ copy }`, the path of the copy of the file that was there (`null` when there was none). `null` when
   * it was refused (the session is gone, another start is running, the phase is not blocked) or failed before
   * the empty file was written: the phase and the disk are as they were. A refusal because `project.json` is
   * unreadable (`manifest_unreadable`) or of another project (`project_mismatch`) rejects with a `ProjectOpError`
   * carrying it. Every other refusal with words of its own - any but a failed write (`io`) - is told to `refused`
   * before the `null` (SSD-835). When only the stamp in `project.json`
   * failed, the disk is already changed (the empty file and the copy lie there): the start counts as done and
   * the stamp is made by the next write of the project.
   */
  startOver(refused?: (error: ProjectError) => void): Promise<ContractsStartOverResult | null>;
  /**
   * The document of the store when it is `ready` (with unsaved edits, as the schema), else a read around the
   * store. A file that is not usable is an error with its path: `corrupt`, `newer_version`, `io`,
   * `contracts_path_conflict`; a file of another live schema is `schema_mismatch` (`schemaId` is its owner);
   * a file that is absent while the index promises contracts is `not_found`. No file and no promise: `null`.
   */
  readForExport(): Promise<ProjectResult<ContractsFile | null>>;
  /**
   * The loader of a command from the schema view (the reversal of an edge, 3.5): the same load as `enter`
   * (`beginContractsLoad`; a load that runs is joined, there is no second read; a `blocked` phase is read
   * again), but `inView` is not set. `run` is called synchronously once the load has ended, with the phase it
   * ended in (`ready` or `blocked`). After it, while the view is not entered: a document with no step of the
   * contracts is released when `persistence.contractsSettled()` and the release is armed when it is not,
   * as at `leave`; the store itself refuses to release a document that a step of the contracts is left in (FR-134).
   * A `leave` while the loader waits does not cancel the load (only the load of the entry is cancelled, С-22).
   * `null`: no result — the session is gone or the load was dropped, a "Start over" is writing, or the chunk
   * of this part did not come (not an exception).
   */
  withContracts<T>(run: (phase: ContractsPhase) => T): Promise<T | null>;
}

/** A copy that is to be named: its path and what is said of it. */
export interface AsideCopy extends AsideMarks {
  path: string;
}

/** What a call tells of the copy it made, if it made one. */
export interface MadeCopy extends AsideMarks {
  aside: string | null;
}

export interface SessionContractsOptions {
  storage: StorageAdapter;
  queue: ProjectWriteQueue;
  store: EditorStore;
  schemaId: string;
  /** `persistence.contractsSettled()` of the persistence that is built with `write` of this object. */
  contractsSettled: () => boolean;
  /** False once the session is gone (another schema was opened, the project was left): a late result is dropped (С-16). */
  isCurrent: () => boolean;
  /**
   * The copy that was made: by a write of C (`appeared`), or by "Start over" of a file that was there
   * (`startedOver`) (С-21). `dropped`: the copied file of this schema held contracts of edges that the schema never
   * had in this session (SSD-893). `other`: it was not a file of this schema (SSD-968).
   */
  onAside: (copy: AsideCopy, cause: ValueOf<typeof CONTRACTS_ASIDE_CAUSE>) => void;
}

export interface SessionContractsParts {
  contracts: SessionContracts;
  /**
   * The write of the contracts part for the persistence: through the queue of the project, with the base of the write.
   * `untouched` (FR-3): the document has no edits of its own; an empty one is then not written at all, another leaves a
   * file that says the same as it is and copies one that says otherwise. `keep` (G-53, G-56): nothing at all is edited and the
   * sheet on the disk was left as it lay, so any file of
   * this schema is left as it is, and an empty document is not written either. Resolves with `schemaLost` when the file was
   * written for a schema that has no record in `project.json` (G-26). A refusal may carry `schemaLost` as well.
   */
  write: (
    doc: ContractsFile,
    untouched?: true,
    keep?: true,
  ) => Promise<Pick<ProjectError, 'schemaLost'> | void>;
}

/** One write of the contracts part, as `SessionContractsParts.write` was asked for it. */
export interface ContractsPartWrite {
  doc: ContractsFile;
  isUntouched?: true | undefined;
  isKept?: true | undefined;
}

export interface SeenWriteFailure {
  failure?: ContractsWriteFailure;
}
