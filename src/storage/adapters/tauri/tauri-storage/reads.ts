import { exists as fsExists, readDir, readFile, readTextFile, stat } from '@tauri-apps/plugin-fs';
import type { StorageEntry, StorageEntryKind } from '../../../../common/types/storage/adapter';
import type { KeyedTaskQueue } from '../../../../common/types/storage/encode-sliced';
import { STORAGE_ERROR } from '../../../../common/constants/storage/storage-error';
import { STORAGE_ENTRY_KIND } from '../../../../common/constants/storage/storage-entry-kind';
import { compareCodeUnits } from '../../../adapter';
import { StorageError } from '../../../errors';
import { pathKey } from '../../encode-sliced';
import { kindOf, wrapIo } from './probe';

// Read guarantee (readText, readBytes, exists, list, fileId): a read called after a change of the same path was
// called sees that change, awaited or not; a read with no change pending may lag by a microtask.
export async function afterChanges(ordered: KeyedTaskQueue, path: string): Promise<void> {
  const pending = ordered.settled(pathKey(path));

  if (pending !== undefined) {
    await pending;
  }
}

function expectFile(kind: StorageEntryKind | null, path: string): void {
  if (kind === null) {
    throw new StorageError(STORAGE_ERROR.notFound, `No such file: ${path}`, { path });
  }

  if (kind === STORAGE_ENTRY_KIND.dir) {
    throw new StorageError(STORAGE_ERROR.io, `Is a directory: ${path}`, { path });
  }
}

export async function readTextAt(ordered: KeyedTaskQueue, path: string): Promise<string> {
  await afterChanges(ordered, path);
  const kind = await kindOf(path);

  expectFile(kind, path);

  return wrapIo(path, 'Read', () => readTextFile(path));
}

export async function readBytesAt(ordered: KeyedTaskQueue, path: string): Promise<Uint8Array> {
  await afterChanges(ordered, path);
  const kind = await kindOf(path);

  expectFile(kind, path);

  return wrapIo(path, 'Read', () => readFile(path));
}

export async function existsAt(ordered: KeyedTaskQueue, path: string): Promise<boolean> {
  await afterChanges(ordered, path);

  try {
    return await fsExists(path);
  } catch {
    return false;
  }
}

export async function listAt(ordered: KeyedTaskQueue, dir: string): Promise<StorageEntry[]> {
  await afterChanges(ordered, dir);
  const kind = await kindOf(dir);

  if (kind === null) {
    throw new StorageError(STORAGE_ERROR.notFound, `No such directory: ${dir}`, { path: dir });
  }

  if (kind === STORAGE_ENTRY_KIND.file) {
    throw new StorageError(STORAGE_ERROR.notADirectory, `Not a directory: ${dir}`, {
      path: dir,
    });
  }

  const entries = await wrapIo(dir, 'List', () => readDir(dir));
  const result: StorageEntry[] = entries.map((entry) => ({
    name: entry.name,
    kind: entry.isDirectory ? STORAGE_ENTRY_KIND.dir : STORAGE_ENTRY_KIND.file,
  }));

  return result.sort((left, right) => compareCodeUnits(left.name, right.name));
}

export async function fileIdAt(ordered: KeyedTaskQueue, path: string): Promise<string | null> {
  await afterChanges(ordered, path);

  try {
    const info = await stat(path);

    // The plugin fills dev and ino on Unix only; on Windows they are null.
    return typeof info.dev === 'number' && typeof info.ino === 'number'
      ? `${info.dev}:${info.ino}`
      : null;
  } catch {
    return null;
  }
}
