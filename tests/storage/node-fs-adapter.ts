// Независимая реализация StorageAdapter на файловой системе Node. Написана по контракту
// src/storage/adapter.ts и таблице кодов src/storage/errors.ts, а не по адаптеру Tauri.
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import type { StorageErrorCode } from '@/common/types/storage/errors';
import { StorageError } from '@/storage/errors';
import { joinPath } from '@/storage/adapter';

function byName(left: string, right: string) {
  if (left < right) {
    return -1;
  }

  if (left > right) {
    return 1;
  }

  return 0;
}

/** Бросается из onBeforeRename, чтобы изобразить смерть процесса: временный файл остаётся на диске. */
export class SimulatedCrash extends Error {}

export interface NodeFsAdapterOptions {
  /** Вызывается после записи временного файла и до переименования в целевой. */
  onBeforeRename?: (target: string) => void | Promise<void>;
}

function errno(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;
}

function fail(code: StorageErrorCode, path: string, cause: unknown): StorageError {
  return new StorageError(code, `${code}: ${path}`, { path, cause });
}

function parentOf(path: string): string {
  const cut = path.lastIndexOf('/');

  return cut <= 0 ? '/' : path.slice(0, cut);
}

/**
 * The code of an ENOTDIR from rmdir of `path`, which is both "the path is a file" and "a folder of the path is a
 * file" (that path is not there). The Tauri adapter looks at a path the way `stat` does, which follows links, and
 * its command refuses a link as no folder: a link to a folder is `io`, a dangling link is not there (`not_found`),
 * a link to a file is a file (`not_a_directory`).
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
      // Как TextDecoder по умолчанию (Tauri и память): ровно один ведущий BOM снимается.
      return new TextDecoder().decode(await fs.readFile(path));
    } catch (error) {
      const code = errno(error);

      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw fail('not_found', path, error);
      }

      throw fail('io', path, error);
    }
  }

  /** Байты файла как они лежат на диске, без декодирования; ошибки — как у readText (каталог — EISDIR → io). */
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
   * По контракту `fileId` (src/storage/adapter.ts, SSD-513): `dev:ino` из stat(2), который, как `stat` плагина fs,
   * идёт по ссылке; файла нет или stat не удался — null, никогда не бросает. bigint — чтобы большой ino не округлялся.
   */
  async fileId(path: string): Promise<string | null> {
    try {
      const info = await fs.stat(path, { bigint: true });

      return `${info.dev}:${info.ino}`;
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
      .sort((left, right) => byName(left.name, right.name));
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

    try {
      const parentStat = await fs.stat(parent);

      if (!parentStat.isDirectory()) {
        throw fail('not_a_directory', path, undefined);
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

    const target = await fs.stat(path).then(
      (stat) => stat,
      () => null,
    );

    if (target?.isDirectory()) {
      throw fail('io', path, undefined);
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

      throw error instanceof StorageError || error instanceof SimulatedCrash
        ? error
        : fail('io', path, error);
    }
  }
}
