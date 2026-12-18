import type { SchemaFile } from '../../model';
import type { ContractsFile } from '../../model/contracts';

/** A part of the saved document: the schema file or the contracts file. */
export type PersistedPart = 'schema' | 'contracts';

/** What persistence reads from the store state. The core store provides it structurally. */
export interface PersistableState {
  schema: SchemaFile;
  /** Structurally compatible with the store's contracts phase; only the document of `ready` is written. */
  contracts: { kind: 'ready'; doc: ContractsFile } | { kind: 'unloaded' | 'loading' | 'blocked' };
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
  /** Own literal for the part, so that saving does not depend on the types of the editor core. */
  markSaved: (part: PersistedPart) => void;
}

/** What persistence needs of the store. */
export interface PersistableStore {
  getState: () => PersistableState;
  subscribe: (listener: (state: PersistableState, prev: PersistableState) => void) => () => void;
}

/**
 * The state of a store that holds a schema only (it has no contracts part, no revisions): the
 * shape of the editor store before the contracts part. `createPersistence` accepts it together
 * with a single `save` and treats the contracts part as absent.
 */
export interface SchemaOnlyState {
  schema: SchemaFile;
  isDirty: boolean;
  /** Grows only when the schema is replaced (loaded): unequal reads mean a replacement in between. */
  schemaEpoch: number;
  markSaved: () => void;
}

export interface SchemaOnlyStore {
  getState: () => SchemaOnlyState;
  subscribe: (listener: (state: SchemaOnlyState, prev: SchemaOnlyState) => void) => () => void;
}
