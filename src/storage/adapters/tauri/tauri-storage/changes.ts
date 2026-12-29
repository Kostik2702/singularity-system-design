import { mkdir as fsMkdir } from '@tauri-apps/plugin-fs';
import type { KeyedTaskQueue } from '../../../../common/types/storage/encode-sliced';
import { STORAGE_ERROR } from '../../../../common/constants/storage/storage-error';
import { STORAGE_ENTRY_KIND } from '../../../../common/constants/storage/storage-entry-kind';
import { StorageError } from '../../../errors';
import { SLICED_ABOVE_CHARS, encodeTextSliced, pathKey } from '../../encode-sliced';
import { atomicWrite, removeEmptyEntry, removeEntry } from './commands';
import { kindOf, nearestAncestorKind, wrapIo } from './probe';
import { afterChanges } from './reads';

const encoder = new TextEncoder();

// Every change of one path goes one after another in the order of the calls, though a long text takes longer to
// encode; a read of the path waits for the changes called before it. The key is the normalised path, as in memory.
function queueChange<Result>(
  ordered: KeyedTaskQueue,
  path: string,
  task: () => Promise<Result>,
): Promise<Result> {
  return ordered(pathKey(path), task);
}

export function writeTextTo(ordered: KeyedTaskQueue, path: string, text: string): Promise<void> {
  return queueChange(ordered, path, async () => {
    // a long text is encoded in slices (NFR-21b); a short one in the same turn, as before
    const bytes =
      text.length > SLICED_ABOVE_CHARS ? await encodeTextSliced(text) : encoder.encode(text);

    await atomicWrite(path, bytes);
  });
}

export function writeBytesTo(
  ordered: KeyedTaskQueue,
  path: string,
  bytes: Uint8Array,
): Promise<void> {
  // Copied now: the caller may reuse its buffer while the checks before the write, or an earlier change of the
  // path, are awaited.
  const copy = bytes.slice();

  return queueChange(ordered, path, () => atomicWrite(path, copy));
}

export function makeDirAt(ordered: KeyedTaskQueue, dir: string): Promise<void> {
  return queueChange(ordered, dir, async () => {
    const kind = await kindOf(dir);

    if (kind === STORAGE_ENTRY_KIND.dir) {
      return;
    }

    if (kind === STORAGE_ENTRY_KIND.file) {
      throw new StorageError(STORAGE_ERROR.alreadyExists, `A file already exists at ${dir}`, {
        path: dir,
      });
    }

    const ancestorKind = await nearestAncestorKind(dir);

    if (ancestorKind === STORAGE_ENTRY_KIND.file) {
      throw new StorageError(STORAGE_ERROR.notADirectory, `An ancestor is a file: ${dir}`, {
        path: dir,
      });
    }

    await wrapIo(dir, 'Mkdir', () => fsMkdir(dir, { recursive: true }));
  });
}

export function removeAt(ordered: KeyedTaskQueue, path: string): Promise<void> {
  return queueChange(ordered, path, async () => {
    const kind = await kindOf(path);

    if (kind === null) {
      throw new StorageError(STORAGE_ERROR.notFound, `No such path: ${path}`, { path });
    }

    await wrapIo(path, 'Remove', () => removeEntry(path));
  });
}

export async function removeEmptyDirAt(ordered: KeyedTaskQueue, path: string): Promise<void> {
  // Waits for the changes called before it but does not join the chain: the command is where it races with other
  // writers of the folder (the race tests do their own `remove` / `writeText` of this path from inside it).
  await afterChanges(ordered, path);
  const kind = await kindOf(path);

  if (kind === null) {
    throw new StorageError(STORAGE_ERROR.notFound, `No such path: ${path}`, { path });
  }

  if (kind === STORAGE_ENTRY_KIND.file) {
    throw new StorageError(STORAGE_ERROR.notADirectory, `Not a directory: ${path}`, { path });
  }

  await wrapIo(path, 'Remove', () => removeEmptyEntry(path));
}
