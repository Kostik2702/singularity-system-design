// Независимая реализация StorageAdapter на файловой системе Node. Написана по контракту
// src/storage/adapter.ts и таблице кодов src/storage/errors.ts, а не по адаптеру Tauri.
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { StorageError } from '../../src/storage/errors';
import type { StorageAdapter, StorageEntry } from '../../src/storage/adapter';
import type { StorageErrorCode } from '../../src/storage/errors';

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

function joinParts(...parts: string[]): string {
  const nonEmpty = parts.filter((part) => part.length > 0);
  if (nonEmpty.length === 0) return '';
  const absolute = (nonEmpty[0] as string).startsWith('/');
  const body = nonEmpty
    .join('/')
    .split('/')
    .filter((segment) => segment.length > 0)
    .join('/');
  return absolute ? `/${body}` : body;
}

function parentOf(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut <= 0 ? '/' : path.slice(0, cut);
}

export class NodeFsAdapter implements StorageAdapter {
  constructor(private readonly options: NodeFsAdapterOptions = {}) {}

  join(...parts: string[]): string {
    return joinParts(...parts);
  }

  async readText(path: string): Promise<string> {
    try {
      return await fs.readFile(path, 'utf8');
    } catch (error) {
      const code = errno(error);
      if (code === 'ENOENT' || code === 'ENOTDIR') throw fail('not_found', path, error);
      throw fail('io', path, error);
    }
  }

  async writeText(path: string, text: string): Promise<void> {
    await this.atomicWrite(path, Buffer.from(text, 'utf8'));
  }

  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    await this.atomicWrite(path, Buffer.from(bytes));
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
      if (code === 'ENOENT') throw fail('not_found', dir, error);
      if (code === 'ENOTDIR') throw fail('not_a_directory', dir, error);
      throw fail('io', dir, error);
    }
    return names
      .map((entry): StorageEntry => ({
        name: entry.name,
        kind: entry.isDirectory() ? 'dir' : 'file',
      }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  async mkdir(dir: string): Promise<void> {
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      const code = errno(error);
      if (code === 'EEXIST') throw fail('already_exists', dir, error);
      if (code === 'ENOTDIR') throw fail('not_a_directory', dir, error);
      throw fail('io', dir, error);
    }
  }

  async remove(path: string): Promise<void> {
    try {
      await fs.rm(path, { recursive: true });
    } catch (error) {
      if (errno(error) === 'ENOENT') throw fail('not_found', path, error);
      throw fail('io', path, error);
    }
  }

  private async atomicWrite(path: string, data: Buffer): Promise<void> {
    const parent = parentOf(path);
    try {
      const parentStat = await fs.stat(parent);
      if (!parentStat.isDirectory()) throw fail('not_a_directory', path, undefined);
    } catch (error) {
      if (error instanceof StorageError) throw error;
      const code = errno(error);
      if (code === 'ENOENT') throw fail('not_found', path, error);
      if (code === 'ENOTDIR') throw fail('not_a_directory', path, error);
      throw fail('io', path, error);
    }
    const target = await fs.stat(path).then(
      (stat) => stat,
      () => null,
    );
    if (target?.isDirectory()) throw fail('io', path, undefined);

    const tmp = `${parent === '/' ? '' : parent}/.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await fs.writeFile(tmp, data);
      await this.options.onBeforeRename?.(path);
      await fs.rename(tmp, path);
    } catch (error) {
      if (!(error instanceof SimulatedCrash)) await fs.rm(tmp, { force: true });
      throw error instanceof StorageError || error instanceof SimulatedCrash
        ? error
        : fail('io', path, error);
    }
  }
}
