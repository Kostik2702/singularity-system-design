import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import type { DocPart } from './doc-part';
import type { ReadyContractsPhase } from './ready-contracts-phase';

/** What persistence reads from the store state. The core store provides it structurally. */
export interface PersistableState {
  schema: SchemaFile;
  /** Structurally compatible with the store's contracts phase; only the document of `ready` is written. */
  contracts: ReadyContractsPhase | UnwrittenContractsPhase;
  schemaDirty: boolean;
  contractsDirty: boolean;
  /** Grows only when the schema is replaced (loaded): unequal reads mean a replacement in between. */
  schemaEpoch: number;
  /**
   * Revisions of the parts: the writer calls a part saved when its revision is the same before and
   * after the write, not when its reference is (an edit outside the history changes the reference only).
   */
  schemaRev: number;
  contractsRev: number;
  /**
   * A linked step (a reversal) lies between the saved and the current state of a part: the writer goes
   * contracts first and writes the schema only after the contracts were written.
   */
  linkedUnsaved: boolean;
  /**
   * The saved reversal steps of the schema and of the contracts differ in either direction (SSD-743: a step of the
   * contracts on disk and not of the schema, or the mirror one); not read by the writer, the session reads it.
   */
  linkedHalfSaved: boolean;
  /**
   * The reversal steps applied now, and the move of the linked positions of a part to such a mark. The writer
   * takes the mark before a write and gives it back, for the schema as for the contracts, when the file is on disk
   * but the part cannot be marked saved (it changed during the write, or the write failed after the file was
   * written): the store then still knows what the disk holds (`linkedHalfSaved`). `recordFailed` is true when only the
   * record of the written file failed: the part stays dirty until `markSaved`. Absent: nothing linked.
   */
  linkedMark?: () => ReadonlySet<number>;
  markLinkedWritten?: (part: DocPart, mark: ReadonlySet<number>, recordFailed?: boolean) => void;
  /** `DocPart` has a file of its own, so that saving does not depend on the types of the editor core. */
  markSaved: (part: DocPart) => void;
}

/** A phase without a document: there is nothing of it to write. */
export interface UnwrittenContractsPhase {
  kind:
    | typeof CONTRACTS_PHASE.unloaded
    | typeof CONTRACTS_PHASE.loading
    | typeof CONTRACTS_PHASE.blocked;
}

/** What persistence needs of the store. */
export interface PersistableStore {
  getState: () => PersistableState;
  subscribe: (listener: (state: PersistableState, prev: PersistableState) => void) => () => void;
}
