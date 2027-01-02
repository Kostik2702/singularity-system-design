import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import type { DocPart } from './doc-part';
import type { ReadyContractsPhase } from './ready-contracts-phase';

/** The core store provides it structurally. */
export interface PersistableState {
  schema: SchemaFile;
  /** Only the document of the `ready` phase is written. */
  contracts: ReadyContractsPhase | UnwrittenContractsPhase;
  hasUnsavedSchema: boolean;
  hasUnsavedContracts: boolean;
  /**
   * The revision of the sheet differs from the saved one; a mark the writer puts is no edit. Absent: the store cannot
   * tell, the sheet counts as not edited.
   */
  hasUnsavedSchemaEdit?: boolean;
  /** Grows only when the schema is replaced (loaded): unequal reads mean a replacement in between. */
  schemaEpoch: number;
  /**
   * Revisions of the parts: the writer calls a part saved when its revision is the same before and
   * after the write, not when its reference is (an edit outside the history changes the reference only).
   */
  schemaRevision: number;
  contractsRevision: number;
  /**
   * A linked step (a reversal) lies between the saved and the current state of a part: the writer goes
   * contracts first and writes the schema only after the contracts were written.
   */
  hasUnsavedLink: boolean;
  /**
   * The saved reversal steps of the schema and of the contracts differ, in either direction. The session
   * reads it, the writer does not.
   */
  hasHalfSavedLink: boolean;
  /**
   * The writer takes the mark before a write and gives it back when the file is on disk but the part
   * cannot be marked saved, so the store still knows what the disk holds. Absent: nothing is linked.
   * See docs/code/core-types.md.
   */
  linkedMark?: () => ReadonlySet<number>;
  markLinkedWritten?: (part: DocPart, mark: ReadonlySet<number>, hasRecordFailed?: boolean) => void;
  /** `DocPart` has a file of its own, so that saving does not depend on the types of the editor core. */
  markSaved: (part: DocPart) => void;
}

export interface UnwrittenContractsPhase {
  kind:
    | typeof CONTRACTS_PHASE.unloaded
    | typeof CONTRACTS_PHASE.loading
    | typeof CONTRACTS_PHASE.blocked;
}

export interface PersistableStore {
  getState: () => PersistableState;
  subscribe: (
    listener: (state: PersistableState, previous: PersistableState) => void,
  ) => () => void;
}
