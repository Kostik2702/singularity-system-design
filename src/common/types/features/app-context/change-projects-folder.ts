export interface ChangeProjectsFolder {
  /**
   * Nothing happens on a cancel or the same folder. True when the write of the new folder failed;
   * the value stays applied, see `AppContextValue.updateSettings`.
   */
  change(): Promise<boolean>;
  /** Of the last `change()`; cleared when the next one starts. */
  hasFailed: boolean;
}
