/** Must match the command names registered in `src-tauri/src/lib.rs`. */
export const TAURI_COMMAND = {
  writeFileAtomic: 'write_file_atomic',
  removeEntry: 'remove_entry',
} as const;
