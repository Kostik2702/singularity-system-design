/** Same values as `SaveState` of the status bar. */
export type PersistenceStatus = 'saved' | 'dirty' | 'saving' | 'error';

export interface PersistenceStatusInput {
  /** A write is running. */
  writing: boolean;
  /** Something is unsaved: the store is dirty, or the disk holds another state than the store. */
  dirty: boolean;
  /** The last write failed and nothing has been written successfully since. */
  failed: boolean;
}
