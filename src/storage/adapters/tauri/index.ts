import { open } from '@tauri-apps/plugin-dialog';
import {
  exists as fsExists,
  mkdir as fsMkdir,
  readDir,
  readTextFile,
  remove as fsRemove,
  rename,
  stat,
  writeFile,
  writeTextFile,
} from '@tauri-apps/plugin-fs';
import { joinPath } from '../../adapter';
import type { StorageAdapter, StorageEntry } from '../../adapter';
import { StorageError } from '../../errors';

// Nothing in this module touches a Tauri API at load time: every plugin call is inside a function.

/**
 * Name of the temporary file a write goes through: a hidden sibling of the target, so the final
 * rename stays on one filesystem. `nonce` keeps concurrent writes to the same target apart.
 */
export function tempFileName(targetName: string, nonce: string): string {
  return `.${targetName}.${nonce}.tmp`;
}

let tempCounter = 0;

function nextNonce(): string {
  tempCounter += 1;
  return `${Date.now().toString(36)}${tempCounter.toString(36)}`;
}

const DRIVE_ROOT = /^[A-Za-z]:$/;

function parentOf(path: string): string {
  const index = path.lastIndexOf('/');
  if (index < 0) return '';
  if (index === 0) return '/';
  const parent = path.slice(0, index);
  // "C:" alone means "the current directory of drive C" on Windows; the root needs the slash.
  return DRIVE_ROOT.test(parent) ? `${parent}/` : parent;
}

function baseOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

type Kind = 'file' | 'dir';

/** The kind of the entry at `path`, or null when nothing is there (or a parent is a file). */
async function kindOf(path: string): Promise<Kind | null> {
  let present: boolean;
  try {
    present = await fsExists(path);
  } catch (cause) {
    throw new StorageError('io', `Cannot check ${path}`, { path, cause });
  }
  if (!present) return null;
  try {
    const info = await stat(path);
    return info.isDirectory ? 'dir' : 'file';
  } catch (cause) {
    throw new StorageError('io', `Cannot stat ${path}`, { path, cause });
  }
}

/** Kind of the nearest existing ancestor of `path` (not `path` itself); null when none exists. */
async function nearestAncestorKind(path: string): Promise<Kind | null> {
  let current = parentOf(path);
  while (current !== '') {
    const kind = await kindOf(current);
    if (kind !== null) return kind;
    const next = parentOf(current);
    if (next === current) return null;
    current = next;
  }
  return null;
}

async function wrapIo<T>(path: string, what: string, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (cause) {
    if (cause instanceof StorageError) throw cause;
    throw new StorageError('io', `${what} failed: ${path}`, { path, cause });
  }
}

async function checkWriteTarget(path: string): Promise<void> {
  const parent = parentOf(path);
  if (parent !== '') {
    const parentKind = await kindOf(parent);
    if (parentKind === 'file') {
      throw new StorageError('not_a_directory', `Not a directory: ${parent}`, { path });
    }
    if (parentKind === null) {
      const ancestor = await nearestAncestorKind(parent);
      if (ancestor === 'file') {
        throw new StorageError('not_a_directory', `An ancestor is a file: ${path}`, { path });
      }
      throw new StorageError('not_found', `Parent directory missing: ${path}`, { path });
    }
  }
  if ((await kindOf(path)) === 'dir') {
    throw new StorageError('io', `Is a directory: ${path}`, { path });
  }
}

async function atomicWrite(
  path: string,
  write: (tempPath: string) => Promise<void>,
): Promise<void> {
  await checkWriteTarget(path);
  const tempPath = joinPath(parentOf(path), tempFileName(baseOf(path), nextNonce()));
  try {
    await write(tempPath);
    await rename(tempPath, path);
  } catch (cause) {
    try {
      await fsRemove(tempPath);
    } catch {
      // Best effort: the temporary file may not exist yet, and the original error matters more.
    }
    throw new StorageError('io', `Write failed: ${path}`, { path, cause });
  }
}

export function createTauriStorage(): StorageAdapter {
  return {
    async readText(path) {
      const kind = await kindOf(path);
      if (kind === null) throw new StorageError('not_found', `No such file: ${path}`, { path });
      if (kind === 'dir') throw new StorageError('io', `Is a directory: ${path}`, { path });
      return wrapIo(path, 'Read', () => readTextFile(path));
    },

    writeText(path, text) {
      return atomicWrite(path, (tempPath) => writeTextFile(tempPath, text));
    },

    writeBytes(path, bytes) {
      const copy = bytes.slice();
      return atomicWrite(path, (tempPath) => writeFile(tempPath, copy));
    },

    async exists(path) {
      try {
        return await fsExists(path);
      } catch {
        return false;
      }
    },

    async list(dir) {
      const kind = await kindOf(dir);
      if (kind === null)
        throw new StorageError('not_found', `No such directory: ${dir}`, { path: dir });
      if (kind === 'file') {
        throw new StorageError('not_a_directory', `Not a directory: ${dir}`, { path: dir });
      }
      const entries = await wrapIo(dir, 'List', () => readDir(dir));
      const result: StorageEntry[] = entries.map((entry) => ({
        name: entry.name,
        kind: entry.isDirectory ? 'dir' : 'file',
      }));
      return result.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },

    async mkdir(dir) {
      const kind = await kindOf(dir);
      if (kind === 'dir') return;
      if (kind === 'file') {
        throw new StorageError('already_exists', `A file already exists at ${dir}`, { path: dir });
      }
      if ((await nearestAncestorKind(dir)) === 'file') {
        throw new StorageError('not_a_directory', `An ancestor is a file: ${dir}`, { path: dir });
      }
      await wrapIo(dir, 'Mkdir', () => fsMkdir(dir, { recursive: true }));
    },

    async remove(path) {
      const kind = await kindOf(path);
      if (kind === null) throw new StorageError('not_found', `No such path: ${path}`, { path });
      await wrapIo(path, 'Remove', () => fsRemove(path, { recursive: kind === 'dir' }));
    },

    join(...parts) {
      return joinPath(...parts);
    },
  };
}

const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/**
 * Opens the native folder picker; null when the user cancels. `recursive` makes the dialog plugin extend
 * the fs scope to the folder AND its subfolders (without it only the folder's direct children are
 * allowed, and projects are subfolders).
 */
export async function pickDirectory(options?: {
  defaultPath?: string;
  title?: string;
}): Promise<string | null> {
  const picked = await open({
    directory: true,
    multiple: false,
    recursive: true,
    ...(options?.defaultPath === undefined ? {} : { defaultPath: options.defaultPath }),
    ...(options?.title === undefined ? {} : { title: options.title }),
  });
  if (picked === null) return null;
  return WINDOWS_PATH.test(picked) ? picked.replaceAll('\\', '/') : picked;
}
