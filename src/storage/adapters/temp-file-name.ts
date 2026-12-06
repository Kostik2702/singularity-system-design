/**
 * Name of the temporary file a write goes through: a hidden sibling of the target, so the final
 * rename stays on one filesystem. `nonce` keeps concurrent writes to the same target apart.
 */
export function tempFileName(targetName: string, nonce: string): string {
  return `.${targetName}.${nonce}.tmp`;
}

// The shape `tempFileName` produces with the nonce the Tauri adapter makes (base 36): `.<target>.<nonce>.tmp`.
const TEMP_FILE_NAME = /^\..+\.[0-9a-z]+\.tmp$/;

/** True for a name `tempFileName` could have produced; any other file, dotfiles and `*.tmp` included, is not ours. */
export function isTempFileName(name: string): boolean {
  return TEMP_FILE_NAME.test(name);
}
