import { exists as fsExists, stat } from '@tauri-apps/plugin-fs';
import type { StorageEntryKind } from '../../../../common/types/storage/adapter';
import { STORAGE_ERROR } from '../../../../common/constants/storage/storage-error';
import { STORAGE_ENTRY_KIND } from '../../../../common/constants/storage/storage-entry-kind';
import { StorageError } from '../../../errors';

const DRIVE_ROOT = /^[A-Za-z]:$/;

function parentOf(path: string): string {
  const index = path.lastIndexOf('/');

  if (index < 0) {
    return '';
  }

  if (index === 0) {
    return '/';
  }

  const parent = path.slice(0, index);

  // "C:" alone means "the current directory of drive C" on Windows; the root needs the slash.
  return DRIVE_ROOT.test(parent) ? `${parent}/` : parent;
}

/** The kind of the entry at `path`, or null when nothing is there (or a parent is a file). */
export async function kindOf(path: string): Promise<StorageEntryKind | null> {
  let isPresent: boolean;

  try {
    isPresent = await fsExists(path);
  } catch (cause) {
    throw new StorageError(STORAGE_ERROR.io, `Cannot check ${path}`, { path, cause });
  }

  if (!isPresent) {
    return null;
  }

  try {
    const info = await stat(path);

    return info.isDirectory ? STORAGE_ENTRY_KIND.dir : STORAGE_ENTRY_KIND.file;
  } catch (cause) {
    throw new StorageError(STORAGE_ERROR.io, `Cannot stat ${path}`, { path, cause });
  }
}

/**
 * Kind of the nearest existing ancestor of `path` (not `path` itself); null when none exists. The window may
 * probe only the default projects folder and the settings folder with their parents ($DOCUMENT, $CONFIG); the
 * fs plugin rejects exists/stat for anything above them, the home folder included. On an account without
 * ~/Documents or ~/.config the climb reaches that edge, and the climb only diagnoses (a file in the way), so
 * it stops there instead of failing: the folder creation that follows is the real test.
 */
export async function nearestAncestorKind(path: string): Promise<StorageEntryKind | null> {
  let current = parentOf(path);

  while (current !== '') {
    let kind: StorageEntryKind | null;

    try {
      kind = await kindOf(current);
    } catch {
      return null;
    }

    if (kind !== null) {
      return kind;
    }

    const next = parentOf(current);

    if (next === current) {
      return null;
    }

    current = next;
  }

  return null;
}

export async function wrapIo<Result>(
  path: string,
  what: string,
  action: () => Promise<Result>,
): Promise<Result> {
  try {
    return await action();
  } catch (cause) {
    if (cause instanceof StorageError) {
      throw cause;
    }

    throw new StorageError(STORAGE_ERROR.io, `${what} failed: ${path}`, { path, cause });
  }
}

export async function checkWriteTarget(path: string): Promise<void> {
  const parent = parentOf(path);

  if (parent !== '') {
    const parentKind = await kindOf(parent);

    if (parentKind === STORAGE_ENTRY_KIND.file) {
      throw new StorageError(STORAGE_ERROR.notADirectory, `Not a directory: ${parent}`, { path });
    }

    if (parentKind === null) {
      const ancestor = await nearestAncestorKind(parent);

      if (ancestor === STORAGE_ENTRY_KIND.file) {
        throw new StorageError(STORAGE_ERROR.notADirectory, `An ancestor is a file: ${path}`, {
          path,
        });
      }

      throw new StorageError(STORAGE_ERROR.notFound, `Parent directory missing: ${path}`, { path });
    }
  }

  const kind = await kindOf(path);

  if (kind === STORAGE_ENTRY_KIND.dir) {
    throw new StorageError(STORAGE_ERROR.io, `Is a directory: ${path}`, { path });
  }
}
