// The shape of the temporary file name the `write_file_atomic` command (src-tauri/src/atomic_write.rs,
// `temp_name`) writes through: a hidden sibling of the target, `.<target>.<nonce>.tmp`, with a nonce of
// `[0-9a-z]+`.
const TEMP_FILE_NAME = /^\..+\.[0-9a-z]+\.tmp$/;

/** True for a name the write command could have made; any other file, dotfiles and `*.tmp` included, is not ours. */
export function isTempFileName(name: string): boolean {
  return TEMP_FILE_NAME.test(name);
}
