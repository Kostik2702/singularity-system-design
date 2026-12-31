import { exists as fsExists, readDir, readFile, readTextFile, stat } from '@tauri-apps/plugin-fs';
import type { FileInfo } from '@tauri-apps/plugin-fs';
import type { StorageEntry, StorageEntryKind } from '@/common/types/storage/adapter';
import type { KeyedTaskQueue } from '@/common/types/storage/serialization/encode-sliced';
import { STORAGE_ERROR } from '@/common/constants/storage/storage-error';
import { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';
import { compareCodeUnits } from '@/storage/adapter';
import { StorageError } from '@/storage/errors';
import { afterChanges } from './path-order';
import { kindOf, wrapIo } from './probe';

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

/** The device and the inode as one string. The plugin fills them on Unix only; on Windows they are null. */
function inodeOf(info: FileInfo): string | null {
  return typeof info.dev === 'number' && typeof info.ino === 'number'
    ? `${info.dev}:${info.ino}`
    : null;
}

export async function fileIdAt(ordered: KeyedTaskQueue, path: string): Promise<string | null> {
  await afterChanges(ordered, path);

  try {
    return inodeOf(await stat(path));
  } catch {
    return null;
  }
}

function markOf(info: FileInfo): string | null {
  const modifiedMs = info.mtime?.getTime() ?? Number.NaN;

  if (!info.isFile || !Number.isFinite(modifiedMs)) {
    return null;
  }

  const mark = `${modifiedMs}:${info.size}`;
  const inode = inodeOf(info);

  return inode === null ? mark : `${mark}:${inode}`;
}

export async function fileMarkAt(ordered: KeyedTaskQueue, path: string): Promise<string | null> {
  await afterChanges(ordered, path);

  try {
    return markOf(await stat(path));
  } catch {
    return null;
  }
}
