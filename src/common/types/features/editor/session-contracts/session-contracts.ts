import type { ContractsStartOverResult } from '@/common/types/features/contracts/contracts-screen';
import type { ContractsPhase, EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  AsideMarks,
  ContractsWriteFailure,
} from '@/common/types/storage/projects/contracts/contracts';
import type { ProjectError, ProjectResult } from '@/common/types/storage/projects/project';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { CONTRACTS_ASIDE_CAUSE } from '@/common/constants/features/editor/contracts-aside-cause';
import type { ProjectWriteQueue } from '@/common/types/features/editor/screen/project-write-queue';

/** Read only when asked for. */
export interface SessionContracts {
  /** `unloaded` | `blocked` → `loading` → `ready` | `blocked`. While loading it is the same load. */
  enter(): Promise<void>;
  /**
   * Cancels a load, or releases a ready document once no write of it is pending.
   * See docs/code/contracts-state.md.
   */
  leave(): void;
  /** Reads again after a block. */
  retry(): Promise<void>;
  /**
   * For a blocked phase: copies the file and writes an empty one; null: refused or failed, nothing
   * changed.
   * See docs/code/contracts-state.md.
   */
  startOver(refused?: (error: ProjectError) => void): Promise<ContractsStartOverResult | null>;
  /**
   * The store document when `ready`, else a read around the store; null: no file and none promised.
   * See docs/code/contracts-state.md for the errors.
   */
  readForExport(): Promise<ProjectResult<ContractsFile | null>>;
  /**
   * The load of `enter` without entering the view, for an edge reversal; null is no result.
   * See docs/code/contracts-state.md.
   */
  withContracts<Value>(run: (phase: ContractsPhase) => Value): Promise<Value | null>;
}

export interface AsideCopy extends AsideMarks {
  path: string;
}

export interface MadeCopy extends AsideMarks {
  aside: string | null;
}

export interface SessionContractsOptions {
  storage: StorageAdapter;
  queue: ProjectWriteQueue;
  store: EditorStore;
  schemaId: string;
  /**
   * `persistence.hasSettledContracts()` of the persistence that is built with `write` of this object.
   */
  hasSettledContracts: () => boolean;
  /** False once the session is gone: a late result is dropped. */
  isCurrent: () => boolean;
  /**
   * `appeared`: by a write; `startedOver`: by "Start over". `hasDropped`: the file held contracts of
   * edges the schema never had here; `other`: it was not a file of this schema.
   */
  onAside: (copy: AsideCopy, cause: ValueOf<typeof CONTRACTS_ASIDE_CAUSE>) => void;
}

export interface SessionContractsParts {
  contracts: SessionContracts;
  /**
   * Writes through the project queue with the base of the write.
   * See docs/code/contracts-state.md for `isUntouched`, `shouldKeep` and `isSchemaLost`.
   */
  write: (
    doc: ContractsFile,
    isUntouched?: true,
    shouldKeep?: true,
  ) => Promise<Pick<ProjectError, 'isSchemaLost'> | void>;
}

export interface ContractsPartWrite {
  doc: ContractsFile;
  isUntouched?: true | undefined;
  isKept?: true | undefined;
}

export interface SeenWriteFailure {
  failure?: ContractsWriteFailure;
}
