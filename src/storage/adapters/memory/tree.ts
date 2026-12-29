import type { StorageEntry } from '@/common/types/storage/adapter';
import type { StoredFileNode, StoredNode } from '@/common/types/storage/memory-storage';
import { STORAGE_ERROR } from '@/common/constants/storage/storage-error';
import { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';
import { compareCodeUnits } from '@/storage/adapter';
import { StorageError } from '@/storage/errors';
import { pathKey } from '@/storage/adapters/encode-sliced';

export const ROOT_KEY = '/';

function segmentsOf(path: string): string[] {
  return path.split('/').filter((segment) => segment !== '');
}

/** The keys of the folders above `path`, the root left out, from the top down. */
function ancestorKeys(path: string): string[] {
  const keys: string[] = [];
  let ancestor = '';

  for (const segment of segmentsOf(path).slice(0, -1)) {
    ancestor += `/${segment}`;
    keys.push(ancestor);
  }

  return keys;
}

/** The key of a path a file may be written at; throws `StorageError` for the root and a folder. */
function writableKey(nodes: Map<string, StoredNode>, path: string): string {
  const key = pathKey(path);

  if (key === ROOT_KEY) {
    throw new StorageError(STORAGE_ERROR.io, 'Cannot write to the root', { path });
  }

  if (nodes.get(key)?.kind === STORAGE_ENTRY_KIND.dir) {
    throw new StorageError(STORAGE_ERROR.io, `Is a directory: ${path}`, { path });
  }

  return key;
}

/** Puts a file, creating the folders above it. */
export function placeFile(nodes: Map<string, StoredNode>, path: string, text: string): void {
  const key = writableKey(nodes, path);

  for (const ancestor of ancestorKeys(path)) {
    const node = nodes.get(ancestor);

    if (node?.kind === STORAGE_ENTRY_KIND.file) {
      throw new StorageError(STORAGE_ERROR.notADirectory, `Not a directory: ${ancestor}`, {
        path,
      });
    }

    if (node === undefined) {
      nodes.set(ancestor, { kind: STORAGE_ENTRY_KIND.dir });
    }
  }

  nodes.set(key, { kind: STORAGE_ENTRY_KIND.file, bytes: new TextEncoder().encode(text) });
}

/** Writes a file into folders that exist. */
export function writeFile(nodes: Map<string, StoredNode>, path: string, bytes: Uint8Array): void {
  const key = writableKey(nodes, path);

  for (const ancestor of ancestorKeys(path)) {
    const node = nodes.get(ancestor);

    if (node === undefined) {
      throw new StorageError(STORAGE_ERROR.notFound, `Parent directory missing: ${path}`, {
        path,
      });
    }

    if (node.kind === STORAGE_ENTRY_KIND.file) {
      throw new StorageError(STORAGE_ERROR.notADirectory, `Not a directory: ${ancestor}`, {
        path,
      });
    }
  }

  nodes.set(key, { kind: STORAGE_ENTRY_KIND.file, bytes });
}

export function fileNodeAt(nodes: Map<string, StoredNode>, path: string): StoredFileNode {
  const node = nodes.get(pathKey(path));

  if (node === undefined) {
    throw new StorageError(STORAGE_ERROR.notFound, `No such file: ${path}`, { path });
  }

  if (node.kind === STORAGE_ENTRY_KIND.dir) {
    throw new StorageError(STORAGE_ERROR.io, `Is a directory: ${path}`, { path });
  }

  return node;
}

function expectDir(nodes: Map<string, StoredNode>, path: string): void {
  const key = pathKey(path);

  if (key === ROOT_KEY) {
    return;
  }

  const node = nodes.get(key);

  if (node === undefined) {
    throw new StorageError(STORAGE_ERROR.notFound, `No such directory: ${path}`, { path });
  }

  if (node.kind === STORAGE_ENTRY_KIND.file) {
    throw new StorageError(STORAGE_ERROR.notADirectory, `Not a directory: ${path}`, { path });
  }
}

/** The direct children of `dir`, sorted by name. */
export function listDir(nodes: Map<string, StoredNode>, dir: string): StorageEntry[] {
  expectDir(nodes, dir);
  const key = pathKey(dir);
  const prefix = key === ROOT_KEY ? ROOT_KEY : `${key}/`;
  const entries: StorageEntry[] = [];

  for (const [nodeKey, node] of nodes) {
    if (!nodeKey.startsWith(prefix)) {
      continue;
    }

    const name = nodeKey.slice(prefix.length);

    if (name !== '' && !name.includes('/')) {
      entries.push({ name, kind: node.kind });
    }
  }

  return entries.sort((left, right) => compareCodeUnits(left.name, right.name));
}

export function makeDirs(nodes: Map<string, StoredNode>, dir: string): void {
  const segments = segmentsOf(dir);
  let key = '';

  for (const [index, segment] of segments.entries()) {
    key += `/${segment}`;
    const node = nodes.get(key);

    if (node === undefined) {
      nodes.set(key, { kind: STORAGE_ENTRY_KIND.dir });
    } else if (node.kind === STORAGE_ENTRY_KIND.file) {
      const isTarget = index === segments.length - 1;

      throw new StorageError(
        isTarget ? STORAGE_ERROR.alreadyExists : STORAGE_ERROR.notADirectory,
        isTarget ? `A file already exists at ${dir}` : `Not a directory: ${key}`,
        { path: dir },
      );
    }
  }
}

/**
 * The key of an existing file or folder that may be removed; throws `StorageError` for any other.
 */
export function removableKey(nodes: Map<string, StoredNode>, path: string): string {
  const key = pathKey(path);

  if (key === ROOT_KEY) {
    throw new StorageError(STORAGE_ERROR.io, 'Cannot remove the root', { path });
  }

  if (!nodes.has(key)) {
    throw new StorageError(STORAGE_ERROR.notFound, `No such path: ${path}`, { path });
  }

  return key;
}

function hasChildren(nodes: Map<string, StoredNode>, key: string): boolean {
  const prefix = `${key}/`;

  for (const nodeKey of nodes.keys()) {
    if (nodeKey.startsWith(prefix)) {
      return true;
    }
  }

  return false;
}

/** The key of an existing folder with nothing inside; throws `StorageError` for any other path. */
export function emptyDirKey(nodes: Map<string, StoredNode>, path: string): string {
  const key = removableKey(nodes, path);

  if (nodes.get(key)?.kind === STORAGE_ENTRY_KIND.file) {
    throw new StorageError(STORAGE_ERROR.notADirectory, `Not a directory: ${path}`, { path });
  }

  if (hasChildren(nodes, key)) {
    throw new StorageError(STORAGE_ERROR.notEmpty, `Directory is not empty: ${path}`, { path });
  }

  return key;
}

export function removeSubtree(nodes: Map<string, StoredNode>, key: string): void {
  const prefix = `${key}/`;

  for (const nodeKey of [...nodes.keys()]) {
    if (nodeKey === key || nodeKey.startsWith(prefix)) {
      nodes.delete(nodeKey);
    }
  }
}
