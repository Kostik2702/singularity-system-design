/** The operations of the storage adapter, as the fake storages name them. */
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
} as const;
