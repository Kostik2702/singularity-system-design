import type { SchemaFile } from '../../model';

/** What persistence reads from the store state. `EditorState` fits it structurally. */
export interface PersistableState {
  schema: SchemaFile;
  isDirty: boolean;
  /** Grows only when the schema is replaced (loaded): unequal reads mean a replacement in between. */
  schemaEpoch: number;
  markSaved: () => void;
}

/** What persistence needs of the store. `EditorStore` fits it structurally. */
export interface PersistableStore {
  getState: () => PersistableState;
  subscribe: (listener: (state: PersistableState, prev: PersistableState) => void) => () => void;
}
