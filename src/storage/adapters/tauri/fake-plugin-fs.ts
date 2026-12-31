import { vi } from 'vitest';
import { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';
import { STORAGE_OP } from '@/common/constants/storage/storage-op';
import { STORAGE_ERROR } from '@/common/constants/storage/storage-error';
import { TAURI_COMMAND } from '@/common/constants/storage/tauri-command';

// An in-memory stand-in for @tauri-apps/plugin-fs and our `write_file_atomic` and `remove_entry`.
// What it assumes about them is not verified on a real disk. See docs/code/storage.md.

type Node =
  | { kind: typeof STORAGE_ENTRY_KIND.dir }
  | { kind: typeof STORAGE_ENTRY_KIND.file; bytes: Uint8Array; modifiedMs: number };

const nodes = new Map<string, Node>();
// A clock of the writes, not of the wall: two writes never share a time. Folders show the latest one.
let lastModifiedMs = 0;
const failures: { operation: string; isMatch: (path: string) => boolean; error: Error }[] = [];

function key(path: string): string {
  return `/${path
    .split('/')
    .filter((segment) => segment !== '')
    .join('/')}`;
}

function enoent(path: string): Error {
  return new Error(`No such file or directory (os error 2): ${path}`);
}

function checkInjected(operation: string, path: string): void {
  const hit = failures.find((failure) => failure.operation === operation && failure.isMatch(path));

  if (hit) {
    throw hit.error;
  }
}

function lookup(path: string): Node | undefined {
  const pathKey = key(path);

  if (pathKey === '/') {
    return { kind: STORAGE_ENTRY_KIND.dir };
  }

  const parts = pathKey.slice(1).split('/');
  let ancestor = '';

  for (const part of parts.slice(0, -1)) {
    ancestor += `/${part}`;

    if (nodes.get(ancestor)?.kind !== STORAGE_ENTRY_KIND.dir) {
      return undefined;
    }
  }

  return nodes.get(pathKey);
}

function requireParentDir(path: string): void {
  const parts = key(path).slice(1).split('/');
  let ancestor = '';

  for (const part of parts.slice(0, -1)) {
    ancestor += `/${part}`;
    const node = nodes.get(ancestor);

    if (node === undefined) {
      throw enoent(path);
    }

    if (node.kind === STORAGE_ENTRY_KIND.file) {
      throw new Error(`Not a directory (os error 20): ${path}`);
    }
  }
}

function children(path: string): [string, Node][] {
  const prefix = key(path) === '/' ? '/' : `${key(path)}/`;
  const result: [string, Node][] = [];

  for (const [storedKey, node] of nodes) {
    if (!storedKey.startsWith(prefix)) {
      continue;
    }

    const name = storedKey.slice(prefix.length);

    if (name !== '' && !name.includes('/')) {
      result.push([name, node]);
    }
  }

  return result;
}

function put(path: string, bytes: Uint8Array, operation: string): void {
  checkInjected(operation, path);
  requireParentDir(path);

  if (lookup(path)?.kind === STORAGE_ENTRY_KIND.dir) {
    throw new Error(`Is a directory (os error 21): ${path}`);
  }

  lastModifiedMs += 1;
  nodes.set(key(path), {
    kind: STORAGE_ENTRY_KIND.file,
    bytes: bytes.slice(),
    modifiedMs: lastModifiedMs,
  });
}

// Nullable as the plugin types it, so that a test can answer without a time.
function mtimeOf(node: Node): Date | null {
  return new Date(node.kind === STORAGE_ENTRY_KIND.file ? node.modifiedMs : lastModifiedMs);
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export const fsModule = {
  exists: vi.fn(async (path: string) => {
    checkInjected(STORAGE_OP.exists, path);

    return lookup(path) !== undefined;
  }),
  stat: vi.fn(async (path: string) => {
    checkInjected('stat', path);
    const node = lookup(path);

    if (node === undefined) {
      throw enoent(path);
    }

    return {
      isFile: node.kind === STORAGE_ENTRY_KIND.file,
      isDirectory: node.kind === STORAGE_ENTRY_KIND.dir,
      isSymlink: false,
      mtime: mtimeOf(node),
      size: node.kind === STORAGE_ENTRY_KIND.file ? node.bytes.length : 0,
    };
  }),
  readDir: vi.fn(async (path: string) => {
    checkInjected('readDir', path);
    const node = lookup(path);

    if (node === undefined) {
      throw enoent(path);
    }

    if (node.kind === STORAGE_ENTRY_KIND.file) {
      throw new Error(`Not a directory (os error 20): ${path}`);
    }

    // Real readDir order is unspecified; reverse so that sorting must be done by the adapter.
    return children(path)
      .map(([name, child]) => ({
        name,
        isDirectory: child.kind === STORAGE_ENTRY_KIND.dir,
        isFile: child.kind === STORAGE_ENTRY_KIND.file,
        isSymlink: false,
      }))
      .reverse();
  }),
  readTextFile: vi.fn(async (path: string) => {
    checkInjected('readTextFile', path);
    const node = lookup(path);

    if (node === undefined) {
      throw enoent(path);
    }

    if (node.kind === STORAGE_ENTRY_KIND.dir) {
      throw new Error(`Is a directory (os error 21): ${path}`);
    }

    return decoder.decode(node.bytes);
  }),
  readFile: vi.fn(async (path: string) => {
    checkInjected('readFile', path);
    const node = lookup(path);

    if (node === undefined) {
      throw enoent(path);
    }

    if (node.kind === STORAGE_ENTRY_KIND.dir) {
      throw new Error(`Is a directory (os error 21): ${path}`);
    }

    return node.bytes.slice();
  }),
  writeTextFile: vi.fn(async (path: string, data: string) => {
    put(path, encoder.encode(data), 'writeTextFile');
  }),
  writeFile: vi.fn(async (path: string, data: Uint8Array) => {
    put(path, data, 'writeFile');
  }),
  rename: vi.fn(async (from: string, to: string) => {
    checkInjected(STORAGE_OP.rename, from);
    const node = lookup(from);

    if (node === undefined) {
      throw enoent(from);
    }

    requireParentDir(to);

    if (lookup(to)?.kind === STORAGE_ENTRY_KIND.dir) {
      throw new Error(`Is a directory (os error 21): ${to}`);
    }

    nodes.delete(key(from));
    nodes.set(key(to), node);
  }),
  mkdir: vi.fn(async (path: string, options?: { recursive?: boolean }) => {
    checkInjected(STORAGE_OP.mkdir, path);
    const existing = lookup(path);

    if (existing?.kind === STORAGE_ENTRY_KIND.dir && options?.recursive === true) {
      return;
    }

    if (existing !== undefined) {
      throw new Error(`File exists (os error 17): ${path}`);
    }

    makeDirs(path, options?.recursive === true);
  }),
  remove: vi.fn(async (path: string, options?: { recursive?: boolean }) => {
    checkInjected(STORAGE_OP.remove, path);
    const node = lookup(path);

    if (node === undefined) {
      throw enoent(path);
    }

    if (
      node.kind === STORAGE_ENTRY_KIND.dir &&
      children(path).length > 0 &&
      options?.recursive !== true
    ) {
      throw new Error(`Directory not empty (os error 39): ${path}`);
    }

    const prefix = `${key(path)}/`;

    for (const storedKey of [...nodes.keys()]) {
      if (storedKey === key(path) || storedKey.startsWith(prefix)) {
        nodes.delete(storedKey);
      }
    }
  }),
};

/** Makes the folder level by level, as the plugin does. */
function makeDirs(path: string, isRecursive: boolean): void {
  const parts = key(path).slice(1).split('/');
  let current = '';

  for (const [index, part] of parts.entries()) {
    current += `/${part}`;
    const node = nodes.get(current);

    if (node?.kind === STORAGE_ENTRY_KIND.file) {
      throw new Error(`Not a directory (os error 20): ${path}`);
    }

    if (node === undefined) {
      if (!isRecursive && index < parts.length - 1) {
        throw enoent(path);
      }

      nodes.set(current, { kind: STORAGE_ENTRY_KIND.dir });
    }
  }
}

/** `remove_entry` with `emptyOnly`: `fs::remove_dir`, which fails on a folder with anything in it. */
function removeEmptyDir(path: string): void {
  const node = lookup(path);

  if (node === undefined) {
    throw enoent(path);
  }

  if (node.kind !== STORAGE_ENTRY_KIND.dir) {
    throw new Error(`Not a directory (os error 20): ${path}`);
  }

  if (children(path).length > 0) {
    throw { code: STORAGE_ERROR.notEmpty, message: 'directory is not empty' };
  }

  nodes.delete(key(path));
}

function removeTree(path: string): void {
  const node = lookup(path);

  if (node === undefined) {
    throw enoent(path);
  }

  const prefix = `${key(path)}/`;

  for (const storedKey of [...nodes.keys()]) {
    if (storedKey === key(path) || storedKey.startsWith(prefix)) {
      nodes.delete(storedKey);
    }
  }
}

/**
 * `misspells` of remove_entry.rs: `emptyOnly` in another spelling (ASCII case, `_` and `-` ignored), not the exact one.
 */
function isMisspellingEmptyOnly(keyName: string): boolean {
  const plain = (text: string) =>
    text.replace(/[_-]/g, '').replace(/[A-Z]/g, (character) => character.toLowerCase());

  return keyName !== 'emptyOnly' && plain(keyName) === plain('emptyOnly');
}

function removeEntry(args: unknown): void {
  const path = (args as { path?: unknown } | undefined)?.path;

  if (typeof path !== 'string') {
    throw new Error('remove_entry: a path is required');
  }

  if (Object.keys(args as object).some((keyName) => isMisspellingEmptyOnly(keyName))) {
    throw 'emptyOnly must be spelled exactly emptyOnly';
  }

  checkInjected(TAURI_COMMAND.removeEntry, path);

  if ((args as { emptyOnly?: unknown }).emptyOnly === true) {
    removeEmptyDir(path);
  } else {
    removeTree(path);
  }
}

export const ipc = {
  invoke: vi.fn(
    async (command: string, args?: unknown, options?: { headers?: Record<string, string> }) => {
      if (command === TAURI_COMMAND.removeEntry) {
        removeEntry(args);

        return;
      }

      if (command !== TAURI_COMMAND.writeFileAtomic) {
        throw new Error(`Command ${command} not found`);
      }

      const encodedPath = options?.headers?.['path'];

      if (encodedPath === undefined || !ArrayBuffer.isView(args)) {
        throw new Error('write_file_atomic: a raw body and a path header are required');
      }

      put(
        decodeURIComponent(encodedPath),
        new Uint8Array(args.buffer, args.byteOffset, args.byteLength),
        TAURI_COMMAND.writeFileAtomic,
      );
    },
  ),
};

(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
  invoke: ipc.invoke,
};

export const fake = {
  /** Empties the file system (leaving the directory /work) and clears call records and injected failures. */
  reset(): void {
    nodes.clear();
    failures.length = 0;
    nodes.set('/work', { kind: STORAGE_ENTRY_KIND.dir });

    for (const mock of Object.values(fsModule)) {
      mock.mockClear();
    }

    ipc.invoke.mockClear();
  },
  /** Makes plugin function `operation` reject for paths accepted by `isMatch`; returns the error it will throw. */
  failOn(
    operation: keyof typeof fsModule | 'write_file_atomic' | 'remove_entry',
    isMatch: (path: string) => boolean = () => true,
  ): Error {
    const error = new Error(`injected ${operation} failure`);

    failures.push({ operation, isMatch, error });

    return error;
  },
  names(dir: string): string[] {
    return children(dir)
      .map(([name]) => name)
      .sort();
  },
};
