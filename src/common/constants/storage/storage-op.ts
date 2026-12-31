/** As the fake storages name them; `rename` is not a method of `StorageAdapter`. */
export const STORAGE_OP = {
  list: 'list',
  rename: 'rename',
  readBytes: 'readBytes',
  writeBytes: 'writeBytes',
  exists: 'exists',
  mkdir: 'mkdir',
  remove: 'remove',
  removeEmptyDir: 'removeEmptyDir',
  readText: 'readText',
  writeText: 'writeText',
  fileMark: 'fileMark',
} as const;
