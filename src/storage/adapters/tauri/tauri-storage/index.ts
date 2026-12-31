import type { StorageAdapter } from '@/common/types/storage/adapter';
import { joinPath } from '@/storage/adapter';
import { orderedByKey } from '@/storage/adapters/encode-sliced';
import { makeDirAt, removeAt, removeEmptyDirAt, writeBytesTo, writeTextTo } from './changes';
import { existsAt, fileIdAt, fileMarkAt, listAt, readBytesAt, readTextAt } from './reads';

// Nothing in this folder touches a Tauri API at load time: every plugin call is inside a function.

export function createTauriStorage(): StorageAdapter {
  const ordered = orderedByKey();

  return {
    readText: (path) => readTextAt(ordered, path),
    readBytes: (path) => readBytesAt(ordered, path),
    writeText: (path, text) => writeTextTo(ordered, path, text),
    writeBytes: (path, bytes) => writeBytesTo(ordered, path, bytes),
    exists: (path) => existsAt(ordered, path),
    list: (dir) => listAt(ordered, dir),
    mkdir: (dir) => makeDirAt(ordered, dir),
    remove: (path) => removeAt(ordered, path),
    removeEmptyDir: (path) => removeEmptyDirAt(ordered, path),
    fileId: (path) => fileIdAt(ordered, path),
    fileMark: (path) => fileMarkAt(ordered, path),
    join: (...parts) => joinPath(...parts),
  };
}
