import { invoke } from '@tauri-apps/api/core';
import {
  exists as fsExists,
  mkdir as fsMkdir,
  readDir,
  readFile,
  readTextFile,
  stat,
} from '@tauri-apps/plugin-fs';
import type {
  StorageEntryKind,
  StorageAdapter,
  StorageEntry,
} from '../../../common/types/storage/adapter';
import type { UncheckedCommandError } from '../../../common/types/storage/errors';
import { STORAGE_ERROR } from '../../../common/constants/storage/storage-error';
import { STORAGE_ENTRY_KIND } from '../../../common/constants/storage/storage-entry-kind';
import { TAURI_COMMAND } from '../../../common/constants/storage/tauri-command';
import { compareCodeUnits, joinPath } from '../../adapter';
import { StorageError } from '../../errors';
import { SLICED_ABOVE_CHARS, encodeTextSliced, orderedByKey, pathKey } from '../encode-sliced';

// Nothing in this module touches a Tauri API at load time: every plugin call is inside a function.

const encoder = new TextEncoder();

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
async function kindOf(path: string): Promise<StorageEntryKind | null> {
  let present: boolean;

  try {
    present = await fsExists(path);
  } catch (cause) {
    throw new StorageError(STORAGE_ERROR.io, `Cannot check ${path}`, { path, cause });
  }

  if (!present) {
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
async function nearestAncestorKind(path: string): Promise<StorageEntryKind | null> {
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

async function wrapIo<T>(path: string, what: string, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (cause) {
    if (cause instanceof StorageError) {
      throw cause;
    }

    throw new StorageError(STORAGE_ERROR.io, `${what} failed: ${path}`, { path, cause });
  }
}

async function checkWriteTarget(path: string): Promise<void> {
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

  if ((await kindOf(path)) === STORAGE_ENTRY_KIND.dir) {
    throw new StorageError(STORAGE_ERROR.io, `Is a directory: ${path}`, { path });
  }
}

/**
 * The write is done by our own Rust command, not by the fs plugin: it writes a hidden temporary file next
 * to the target, flushes it to the disk, renames it over the target and flushes the folder, so a power
 * loss leaves the old file or the new one (the plugin's write never flushes). It checks the path against
 * the fs scope itself and removes its temporary file on any error. The bytes travel as the raw request
 * body and the path as a header, like the plugin's own `write_file`.
 */
async function atomicWrite(path: string, bytes: Uint8Array): Promise<void> {
  await checkWriteTarget(path);

  try {
    await invoke(TAURI_COMMAND.writeFileAtomic, bytes, {
      headers: { path: encodeURIComponent(path) },
    });
  } catch (cause) {
    throw new StorageError(STORAGE_ERROR.io, `Write failed: ${path}`, { path, cause });
  }
}

/**
 * The removal is done by our own Rust command too: the window has no `fs:allow-remove`, because a deny entry of
 * that permission can only name a path, and the folder dialog puts any folder (and everything below it) into the
 * scope, `~/Documents` after an export included. The command refuses a root of the scope and whatever holds one
 * (the projects folder, the settings folder, a folder chosen in the dialog and their ancestors, in every spelling
 * and through links), and removes the rest: a file, a folder with everything in it, a link as a link.
 */
async function removeEntry(path: string): Promise<void> {
  await invoke(TAURI_COMMAND.removeEntry, { path });
}

/** The command tells a full folder by the `code` of its error (`CommandError::NotEmpty`), never by its words. */
function isNotEmpty(cause: unknown): boolean {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    (cause as UncheckedCommandError).code === STORAGE_ERROR.notEmpty
  );
}

/**
 * Same command with `emptyOnly`: it takes the folder with one `rmdir` that the system refuses for a folder with
 * anything in it, so nothing that appears after the checks of the adapter can be lost.
 */
async function removeEmptyEntry(path: string): Promise<void> {
  try {
    await invoke(TAURI_COMMAND.removeEntry, { path, emptyOnly: true });
  } catch (cause) {
    if (isNotEmpty(cause)) {
      throw new StorageError(STORAGE_ERROR.notEmpty, `Directory is not empty: ${path}`, {
        path,
        cause,
      });
    }

    throw cause;
  }
}

export function createTauriStorage(): StorageAdapter {
  // Every change of one path goes one after another in the order of the calls, though a long text takes longer to
  // encode; a read of the path waits for the changes called before it. The key is the normalised path, as in memory.
  const ordered = orderedByKey();
  const changing = <T>(path: string, task: () => Promise<T>): Promise<T> =>
    ordered(pathKey(path), task);
  // Read guarantee (readText, readBytes, exists, list, fileId): a read called after a change of the same path was
  // called sees that change, awaited or not; a read with no change pending may lag by a microtask.
  const afterChanges = async (path: string): Promise<void> => {
    const pending = ordered.settled(pathKey(path));

    if (pending !== undefined) {
      await pending;
    }
  };

  return {
    async readText(path) {
      await afterChanges(path);
      const kind = await kindOf(path);

      if (kind === null) {
        throw new StorageError(STORAGE_ERROR.notFound, `No such file: ${path}`, { path });
      }

      if (kind === STORAGE_ENTRY_KIND.dir) {
        throw new StorageError(STORAGE_ERROR.io, `Is a directory: ${path}`, { path });
      }

      return wrapIo(path, 'Read', () => readTextFile(path));
    },

    async readBytes(path) {
      await afterChanges(path);
      const kind = await kindOf(path);

      if (kind === null) {
        throw new StorageError(STORAGE_ERROR.notFound, `No such file: ${path}`, { path });
      }

      if (kind === STORAGE_ENTRY_KIND.dir) {
        throw new StorageError(STORAGE_ERROR.io, `Is a directory: ${path}`, { path });
      }

      return wrapIo(path, 'Read', () => readFile(path));
    },

    writeText(path, text) {
      return changing(path, async () => {
        // a long text is encoded in slices (NFR-21b); a short one in the same turn, as before
        const bytes =
          text.length > SLICED_ABOVE_CHARS ? await encodeTextSliced(text) : encoder.encode(text);

        await atomicWrite(path, bytes);
      });
    },

    writeBytes(path, bytes) {
      // Copied now: the caller may reuse its buffer while the checks before the write, or an earlier change of the
      // path, are awaited.
      const copy = bytes.slice();

      return changing(path, () => atomicWrite(path, copy));
    },

    async exists(path) {
      await afterChanges(path);

      try {
        return await fsExists(path);
      } catch {
        return false;
      }
    },

    async list(dir) {
      await afterChanges(dir);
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

      return result.sort((a, b) => compareCodeUnits(a.name, b.name));
    },

    mkdir(dir) {
      return changing(dir, async () => {
        const kind = await kindOf(dir);

        if (kind === STORAGE_ENTRY_KIND.dir) {
          return;
        }

        if (kind === STORAGE_ENTRY_KIND.file) {
          throw new StorageError(STORAGE_ERROR.alreadyExists, `A file already exists at ${dir}`, {
            path: dir,
          });
        }

        if ((await nearestAncestorKind(dir)) === STORAGE_ENTRY_KIND.file) {
          throw new StorageError(STORAGE_ERROR.notADirectory, `An ancestor is a file: ${dir}`, {
            path: dir,
          });
        }

        await wrapIo(dir, 'Mkdir', () => fsMkdir(dir, { recursive: true }));
      });
    },

    remove(path) {
      return changing(path, async () => {
        const kind = await kindOf(path);

        if (kind === null) {
          throw new StorageError(STORAGE_ERROR.notFound, `No such path: ${path}`, { path });
        }

        await wrapIo(path, 'Remove', () => removeEntry(path));
      });
    },

    async removeEmptyDir(path) {
      // Waits for the changes called before it but does not join the chain: the command is where it races with other
      // writers of the folder (the race tests do their own `remove` / `writeText` of this path from inside it).
      await afterChanges(path);
      const kind = await kindOf(path);

      if (kind === null) {
        throw new StorageError(STORAGE_ERROR.notFound, `No such path: ${path}`, { path });
      }

      if (kind === STORAGE_ENTRY_KIND.file) {
        throw new StorageError(STORAGE_ERROR.notADirectory, `Not a directory: ${path}`, { path });
      }

      await wrapIo(path, 'Remove', () => removeEmptyEntry(path));
    },

    async fileId(path) {
      await afterChanges(path);

      try {
        const info = await stat(path);

        // The plugin fills dev and ino on Unix only; on Windows they are null.
        return typeof info.dev === 'number' && typeof info.ino === 'number'
          ? `${info.dev}:${info.ino}`
          : null;
      } catch {
        return null;
      }
    },

    join(...parts) {
      return joinPath(...parts);
    },
  };
}
