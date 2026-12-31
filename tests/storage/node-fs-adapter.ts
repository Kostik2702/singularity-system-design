// A second StorageAdapter on the Node file system, written from the adapter contract and error codes,
// not from the Tauri adapter. See docs/code/storage.md, "Paths and adapters".
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import type { StorageErrorCode } from '@/common/types/storage/errors';
import { StorageError } from '@/storage/errors';
import { joinPath } from '@/storage/adapter';
import { byCodeUnits } from '@tests/fixtures/compare';

async function assertParentIsDirectory(path: string, parent: string): Promise<void> {
  try {
    const parentStat = await fs.stat(parent);

    if (!parentStat.isDirectory()) {
      throw fail('not_a_directory', path);
    }
  } catch (error) {
    if (error instanceof StorageError) {
      throw error;
    }

    const code = errno(error);

    if (code === 'ENOENT') {
      throw fail('not_found', path, error);
    }

    if (code === 'ENOTDIR') {
      throw fail('not_a_directory', path, error);
    }

    throw fail('io', path, error);
  }
}

/** Thrown from onBeforeRename to act out a process death: the temp file stays on disk. */
export class SimulatedCrash extends Error {}

export interface NodeFsAdapterOptions {
  /** Called after the temp file is written and before it is renamed to the target. */
  onBeforeRename?: (target: string) => void | Promise<void>;
}

function errno(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;
}

function fail(code: StorageErrorCode, path: string, cause?: unknown): StorageError {
  return new StorageError(code, `${code}: ${path}`, { path, cause });
}

function parentOf(path: string): string {
  const cut = path.lastIndexOf('/');

  return cut <= 0 ? '/' : path.slice(0, cut);
}

/**
 * `rmdir` says ENOTDIR both when `path` is a file and when a folder of the path is one (then it is not there).
 * The Tauri adapter looks like `stat`, following links: a link to a folder is `io`, a dangling one `not_found`,
 * a link to a file `not_a_directory`.
 */
async function notADirectoryCode(path: string): Promise<StorageErrorCode> {
  const own = await fs.lstat(path).then(
    (stat) => stat,
    () => null,
  );

  if (own === null) {
    return 'not_found';
  }

  if (!own.isSymbolicLink()) {
    return 'not_a_directory';
  }

  const target = await fs.stat(path).then(
    (stat) => stat,
    () => null,
  );

  if (target === null) {
    return 'not_found';
  }

  return target.isDirectory() ? 'io' : 'not_a_directory';
}

export class NodeFsAdapter implements StorageAdapter {
  constructor(private readonly options: NodeFsAdapterOptions = {}) {}

  join(...parts: string[]): string {
    return joinPath(...parts);
  }

  async readText(path: string): Promise<string> {
    try {
      // Like TextDecoder by default (Tauri and memory): exactly one leading BOM is dropped.
      return new TextDecoder().decode(await fs.readFile(path));
    } catch (error) {
      const code = errno(error);

      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw fail('not_found', path, error);
      }

      throw fail('io', path, error);
    }
  }

  /** The bytes as they lie on disk, not decoded; errors as for readText (a folder is EISDIR, so `io`). */
  async readBytes(path: string): Promise<Uint8Array> {
    try {
      return new Uint8Array(await fs.readFile(path));
    } catch (error) {
      const code = errno(error);

      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw fail('not_found', path, error);
      }

      throw fail('io', path, error);
    }
  }

  async writeText(path: string, text: string): Promise<void> {
    await this.atomicWrite(path, Buffer.from(text, 'utf8'));
  }

  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    await this.atomicWrite(path, Buffer.from(bytes));
  }

  /**
   * `dev:ino` of stat, which follows links like the fs plugin; no file or a failed stat is null and never throws.
   * bigint keeps a large ino from being rounded.
   */
  async fileId(path: string): Promise<string | null> {
    try {
      const info = await fs.stat(path, { bigint: true });

      return `${info.dev}:${info.ino}`;
    } catch {
      return null;
    }
  }

  /**
   * Modification time, size and `dev:ino`. The time is in nanoseconds: two writes in a row share a millisecond.
   * A folder, no file or a failed stat is null and never throws.
   */
  async fileMark(path: string): Promise<string | null> {
    try {
      const info = await fs.stat(path, { bigint: true });

      return info.isFile() ? `${info.mtimeNs}:${info.size}:${info.dev}:${info.ino}` : null;
    } catch {
      return null;
    }
  }

  async exists(path: string): Promise<boolean> {
    try {
      await fs.stat(path);

      return true;
    } catch {
      return false;
    }
  }

  async list(dir: string): Promise<StorageEntry[]> {
    let names: import('node:fs').Dirent[];

    try {
      names = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      const code = errno(error);

      if (code === 'ENOENT') {
        throw fail('not_found', dir, error);
      }

      if (code === 'ENOTDIR') {
        throw fail('not_a_directory', dir, error);
      }

      throw fail('io', dir, error);
    }

    return names
      .map((entry): StorageEntry => ({
        name: entry.name,
        kind: entry.isDirectory() ? 'dir' : 'file',
      }))
      .sort((left, right) => byCodeUnits(left.name, right.name));
  }

  async mkdir(dir: string): Promise<void> {
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      const code = errno(error);

      if (code === 'EEXIST') {
        throw fail('already_exists', dir, error);
      }

      if (code === 'ENOTDIR') {
        throw fail('not_a_directory', dir, error);
      }

      throw fail('io', dir, error);
    }
  }

  async remove(path: string): Promise<void> {
    try {
      await fs.rm(path, { recursive: true });
    } catch (error) {
      if (errno(error) === 'ENOENT') {
        throw fail('not_found', path, error);
      }

      throw fail('io', path, error);
    }
  }

  async removeEmptyDir(path: string): Promise<void> {
    try {
      await fs.rmdir(path);
    } catch (error) {
      const code = errno(error);

      if (code === 'ENOENT') {
        throw fail('not_found', path, error);
      }

      if (code === 'ENOTDIR') {
        throw fail(await notADirectoryCode(path), path, error);
      }

      if (code === 'ENOTEMPTY' || code === 'EEXIST') {
        throw fail('not_empty', path, error);
      }

      throw fail('io', path, error);
    }
  }

  private async atomicWrite(path: string, data: Buffer): Promise<void> {
    const parent = parentOf(path);

    await assertParentIsDirectory(path, parent);

    const target = await fs.stat(path).then(
      (stat) => stat,
      () => null,
    );

    if (target?.isDirectory()) {
      throw fail('io', path);
    }

    const temporaryPath = `${parent === '/' ? '' : parent}/.${randomBytes(6).toString('hex')}.tmp`;

    try {
      await fs.writeFile(temporaryPath, data);
      await this.options.onBeforeRename?.(path);
      await fs.rename(temporaryPath, path);
    } catch (error) {
      if (!(error instanceof SimulatedCrash)) {
        await fs.rm(temporaryPath, { force: true });
      }

      if (error instanceof StorageError || error instanceof SimulatedCrash) {
        throw error;
      }

      throw fail('io', path, error);
    }
  }
}
