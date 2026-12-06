import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MemoryStorage } from '../../src/storage/adapters/memory/memory-storage';
import { StorageError } from '../../src/storage/errors';
import type { StorageAdapter, StorageEntry } from '../../src/storage/adapter';
import { NodeFsAdapter } from './node-fs-adapter';

/** Хранилище для сценария: адаптер, корень и средства прочитать результат независимо от продукта. */
export interface Backend {
  name: 'memory' | 'disk';
  adapter: StorageAdapter;
  /** Существующая пустая папка. */
  root: string;
  /** Содержимое файла прямым путём (на диске — через fs, не через адаптер). */
  readRaw(file: string): Promise<string>;
  /** Все файлы под папкой: относительный путь -> текст. */
  tree(dir: string): Promise<Map<string, string>>;
  cleanup(): Promise<void>;
}

const created: string[] = [];

/** Папки, созданные и не убранные; тесты проверяют, что список пуст. */
export function leftoverTempDirs(): string[] {
  return created.slice();
}

export async function createMemoryBackend(): Promise<Backend> {
  const adapter = new MemoryStorage();
  const root = '/work';
  await adapter.mkdir(root);
  const walk = async (dir: string, prefix: string, out: Map<string, string>): Promise<void> => {
    for (const entry of await adapter.list(dir)) {
      const full = adapter.join(dir, entry.name);
      if (entry.kind === 'dir') await walk(full, `${prefix}${entry.name}/`, out);
      else out.set(`${prefix}${entry.name}`, await adapter.readText(full));
    }
  };
  return {
    name: 'memory',
    adapter,
    root,
    readRaw: (file) => adapter.readText(file),
    tree: async (dir) => {
      const out = new Map<string, string>();
      await walk(dir, '', out);
      return out;
    },
    cleanup: async () => {},
  };
}

export async function createDiskBackend(
  adapter: StorageAdapter = new NodeFsAdapter(),
): Promise<Backend> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd42-'));
  created.push(root);
  const walk = async (dir: string, prefix: string, out: Map<string, string>): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`, out);
      else out.set(`${prefix}${entry.name}`, await fs.readFile(full, 'utf8'));
    }
  };
  return {
    name: 'disk',
    adapter,
    root,
    readRaw: (file) => fs.readFile(file, 'utf8'),
    tree: async (dir) => {
      const out = new Map<string, string>();
      await walk(dir, '', out);
      return out;
    },
    cleanup: async () => {
      await fs.rm(root, { recursive: true, force: true });
      created.splice(created.indexOf(root), 1);
    },
  };
}

export const BACKENDS = [
  { name: 'memory' as const, create: () => createMemoryBackend() },
  { name: 'disk' as const, create: () => createDiskBackend() },
];

/** Диск с адаптером-обёрткой: тот же каталог, но отказы записи/удаления под управлением теста. */
export async function createBackend(
  name: 'memory' | 'disk',
  wrap?: (inner: StorageAdapter) => StorageAdapter,
): Promise<Backend> {
  const base = name === 'memory' ? await createMemoryBackend() : await createDiskBackend();
  return wrap ? { ...base, adapter: wrap(base.adapter) } : base;
}

/**
 * Обёртка с отказами. Отказ наступает ДО обращения к внутреннему адаптеру: это то, что обещает атомарный
 * адаптер при ошибке записи — прежнее содержимое остаётся.
 */
export class FaultyAdapter implements StorageAdapter {
  writes: string[] = [];
  private failWriteNumber: number | null = null;
  private failRemoves = false;
  private writeCount = 0;

  constructor(private readonly inner: StorageAdapter) {}

  /** Отказать k-й (с 1) записи, считая с этого вызова. */
  failWriteAt(k: number): void {
    this.failWriteNumber = this.writeCount + k;
  }

  failRemove(): void {
    this.failRemoves = true;
  }

  /** Обнулить список успешных записей перед следующей операцией. */
  resetWrites(): void {
    this.writes = [];
  }

  readText(p: string): Promise<string> {
    return this.inner.readText(p);
  }

  async writeText(p: string, text: string): Promise<void> {
    this.gate(p);
    await this.inner.writeText(p, text);
  }

  async writeBytes(p: string, bytes: Uint8Array): Promise<void> {
    this.gate(p);
    await this.inner.writeBytes(p, bytes);
  }

  exists(p: string): Promise<boolean> {
    return this.inner.exists(p);
  }

  list(dir: string): Promise<StorageEntry[]> {
    return this.inner.list(dir);
  }

  mkdir(dir: string): Promise<void> {
    return this.inner.mkdir(dir);
  }

  async remove(p: string): Promise<void> {
    if (this.failRemoves)
      throw new StorageError('io', `Injected remove failure: ${p}`, { path: p });
    await this.inner.remove(p);
  }

  join(...parts: string[]): string {
    return this.inner.join(...parts);
  }

  private gate(p: string): void {
    this.writeCount += 1;
    if (this.failWriteNumber === this.writeCount) {
      this.failWriteNumber = null;
      throw new StorageError('io', `Injected write failure: ${p}`, { path: p });
    }
    this.writes.push(p);
  }
}

export const CLOCK_1 = { now: () => new Date('2026-01-02T03:04:05.000Z') };
export const CLOCK_2 = { now: () => new Date('2026-02-03T04:05:06.000Z') };
export const ISO_1 = '2026-01-02T03:04:05.000Z';
export const ISO_2 = '2026-02-03T04:05:06.000Z';

/** Разбор JSON с явным типом: ожидания в тестах пишутся руками, не берутся из кода продукта. */
export function json(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}
