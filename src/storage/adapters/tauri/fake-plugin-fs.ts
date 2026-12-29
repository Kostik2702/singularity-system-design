import { vi } from 'vitest';
import { STORAGE_ENTRY_KIND } from '../../../common/constants/storage/storage-entry-kind';
import { STORAGE_OP } from '../../../common/constants/storage/storage-op';
import { STORAGE_ERROR } from '../../../common/constants/storage/storage-error';
import { TAURI_COMMAND } from '../../../common/constants/storage/tauri-command';

// An in-memory stand-in for @tauri-apps/plugin-fs. Assumptions about the real plugin, derived from its
// index.d.ts and the Rust fs semantics it wraps (not verified on a real disk):
// - exists() resolves false for a missing path and for a path below a file; it does not reject.
// - stat() rejects for a missing path (and below a file); it follows symlinks.
// - readDir / readTextFile / readFile reject for a missing path or the wrong kind.
// - writeFile / writeTextFile create the file (create defaults to true), never the parent; they reject
//   when the parent is missing or not a directory, or when the target is a directory.
// - rename replaces an existing non-directory target and rejects when the source is missing.
// - mkdir with recursive creates ancestors and accepts an existing directory; it rejects through a file.
// - remove rejects for a missing path and for a non-empty directory unless recursive is set. The adapter does not
//   call it any more (the window has no `fs:allow-remove`), it stays here for the tests that prove that.
// The adapter writes files through our own Rust command `write_file_atomic` and removes through `remove_entry`, not
// through the plugin. The real
// `invoke` of @tauri-apps/api/core runs on top of `window.__TAURI_INTERNALS__.invoke`; importing this module
// installs `ipc.invoke` there, so the fake sits at the native boundary and every test that uses the fake
// disk gets the fake command. It stands in for what the Rust tests of the command prove: the bytes land in
// the target as a whole or not at all, it never creates the parent, it rejects when the target is a
// directory, and it leaves no temporary file behind on an error. `remove_entry` removes a file, or a directory
// with everything in it, and rejects for a missing path (with `emptyOnly`: a folder only if it is empty, as
// `fs::remove_dir` does, and fails with the code `not_empty` if not); that it refuses the roots of the scope and what holds
// them is proven by the Rust tests and by the window's self-check, there is no scope here.

type Node =
  | { kind: typeof STORAGE_ENTRY_KIND.dir }
  | { kind: typeof STORAGE_ENTRY_KIND.file; bytes: Uint8Array };

const nodes = new Map<string, Node>();
const failures: { fn: string; match: (path: string) => boolean; error: Error }[] = [];

function key(path: string): string {
  return `/${path
    .split('/')
    .filter((s) => s !== '')
    .join('/')}`;
}

function enoent(path: string): Error {
  return new Error(`No such file or directory (os error 2): ${path}`);
}

function checkInjected(fn: string, path: string): void {
  const hit = failures.find((f) => f.fn === fn && f.match(path));

  if (hit) {
    throw hit.error;
  }
}

function lookup(path: string): Node | undefined {
  const k = key(path);

  if (k === '/') {
    return { kind: STORAGE_ENTRY_KIND.dir };
  }

  const parts = k.slice(1).split('/');
  let ancestor = '';

  for (const part of parts.slice(0, -1)) {
    ancestor += `/${part}`;

    if (nodes.get(ancestor)?.kind !== STORAGE_ENTRY_KIND.dir) {
      return undefined;
    }
  }

  return nodes.get(k);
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

  for (const [k, node] of nodes) {
    if (!k.startsWith(prefix)) {
      continue;
    }

    const name = k.slice(prefix.length);

    if (name !== '' && !name.includes('/')) {
      result.push([name, node]);
    }
  }

  return result;
}

function put(path: string, bytes: Uint8Array, fn: string): void {
  checkInjected(fn, path);
  requireParentDir(path);

  if (lookup(path)?.kind === STORAGE_ENTRY_KIND.dir) {
    throw new Error(`Is a directory (os error 21): ${path}`);
  }

  nodes.set(key(path), { kind: STORAGE_ENTRY_KIND.file, bytes: bytes.slice() });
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

    const parts = key(path).slice(1).split('/');
    let current = '';

    for (const [index, part] of parts.entries()) {
      current += `/${part}`;
      const node = nodes.get(current);

      if (node?.kind === STORAGE_ENTRY_KIND.file) {
        throw new Error(`Not a directory (os error 20): ${path}`);
      }

      if (node === undefined) {
        if (options?.recursive !== true && index < parts.length - 1) {
          throw enoent(path);
        }

        nodes.set(current, { kind: STORAGE_ENTRY_KIND.dir });
      }
    }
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

    for (const k of [...nodes.keys()]) {
      if (k === key(path) || k.startsWith(prefix)) {
        nodes.delete(k);
      }
    }
  }),
};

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

  for (const k of [...nodes.keys()]) {
    if (k === key(path) || k.startsWith(prefix)) {
      nodes.delete(k);
    }
  }
}

/** `misspells` of remove_entry.rs: `emptyOnly` in another spelling (ASCII case, `_` and `-` ignored), not the exact one. */
function misspellsEmptyOnly(keyName: string): boolean {
  const plain = (text: string) =>
    text.replace(/[_-]/g, '').replace(/[A-Z]/g, (c) => c.toLowerCase());

  return keyName !== 'emptyOnly' && plain(keyName) === plain('emptyOnly');
}

export const ipc = {
  invoke: vi.fn(
    async (command: string, args?: unknown, options?: { headers?: Record<string, string> }) => {
      if (command === TAURI_COMMAND.removeEntry) {
        const path = (args as { path?: unknown } | undefined)?.path;

        if (typeof path !== 'string') {
          throw new Error('remove_entry: a path is required');
        }

        if (Object.keys(args as object).some((k) => misspellsEmptyOnly(k))) {
          throw 'emptyOnly must be spelled exactly emptyOnly';
        }

        checkInjected(TAURI_COMMAND.removeEntry, path);

        if ((args as { emptyOnly?: unknown }).emptyOnly === true) {
          removeEmptyDir(path);
        } else {
          removeTree(path);
        }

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
  /** Makes plugin function `fn` reject for paths accepted by `match`; returns the error it will throw. */
  failOn(
    fn: keyof typeof fsModule | 'write_file_atomic' | 'remove_entry',
    match: (path: string) => boolean = () => true,
  ): Error {
    const error = new Error(`injected ${fn} failure`);

    failures.push({ fn, match, error });

    return error;
  },
  /** Sorted names of the direct children of `dir`, straight from the fake (bypasses the adapter). */
  names(dir: string): string[] {
    return children(dir)
      .map(([name]) => name)
      .sort();
  },
};
