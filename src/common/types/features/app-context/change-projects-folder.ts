export interface ChangeProjectsFolder {
  /**
   * Asks for a folder and saves it as the projects folder. Nothing happens when the picker is cancelled
   * or the same folder is picked. Resolves to `true` when the write of the new folder failed (the
   * value stays applied, see `AppContextValue.updateSettings`).
   */
  change(): Promise<boolean>;
  /** The last `change()` failed to save the folder; cleared when the next one starts. */
  failed: boolean;
}
