import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage, type HeldCall } from '@/storage/testing/scripted-storage';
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

      if (entry.kind === 'dir') {
        await walk(full, `${prefix}${entry.name}/`, out);
      } else {
        out.set(`${prefix}${entry.name}`, await adapter.readText(full));
      }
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

      if (entry.isDirectory()) {
        await walk(full, `${prefix}${entry.name}/`, out);
      } else {
        out.set(`${prefix}${entry.name}`, await fs.readFile(full, 'utf8'));
      }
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
 * Отказать k-й записи (с 1, writeText и writeBytes считаются вместе), считая с этого вызова. Отказ наступает ДО
 * обращения к внутреннему хранилищу: это то, что обещает атомарный адаптер при ошибке записи — прежнее
 * содержимое остаётся.
 */
export function failWriteAt(storage: ScriptedStorage, index: number): void {
  let seen = 0;
  const kth = () => {
    seen += 1;

    return seen === index;
  };

  storage.failOn('writeText', { match: kth });
  storage.failOn('writeBytes', { match: kth });
}

/**
 * ScriptedStorage со счётом записей файла схемы для тестов автосохранения: попытки (в том числе неудачные)
 * с текстом на входе, дошедшие до конца записи, наибольшее число записей одновременно. Запись `watch`-файла
 * можно удерживать (`holding`, `releaseNext`) и ронять (`failNext`); остальные файлы идут как есть.
 */
export class SchemaWriteGate extends ScriptedStorage {
  /** Попытки записи наблюдаемого файла, с текстом на входе. */
  attempts: string[] = [];
  /** Записи любых файлов, дошедшие до конца успешно: путь и текст. */
  done: { path: string; text: string }[] = [];
  maxActive = 0;
  /** Пока истинно, каждая следующая запись наблюдаемого файла ждёт `releaseNext`. */
  holding = false;
  private active = 0;
  private watched = '';
  private failing = 0;
  private waiting: HeldCall[] = [];

  watch(path: string): void {
    this.watched = path;
  }

  /** Ближайшая запись наблюдаемого файла падает сразу, без обращения к внутреннему хранилищу. */
  failNext(): void {
    this.failing += 1;
    this.failOn('writeText', { match: (path) => path === this.watched });
  }

  /** Отпускает самую раннюю удержанную запись; `fail` — она падает, а не пишется. */
  releaseNext(fail = false): void {
    const next = this.waiting.shift();

    if (next === undefined) {
      throw new Error('no held write to release');
    }

    if (fail) {
      next.fail();
    } else {
      next.release();
    }
  }

  held(): number {
    return this.waiting.length;
  }

  /** Сколько записей файла схемы дошло до конца. */
  schemaWrites(): string[] {
    return this.done.filter((world) => world.path === this.watched).map((world) => world.text);
  }

  override async writeText(path: string, text: string): Promise<void> {
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);

    try {
      if (path === this.watched) {
        this.attempts.push(text);

        // отказ, назначенный failNext, срабатывает раньше удержания: удержание ему не готовим
        if (this.failing > 0) {
          this.failing -= 1;
        } else if (this.holding) {
          this.waiting.push(this.hold('writeText', (filePath) => filePath === this.watched));
        }
      }

      await super.writeText(path, text);
      this.done.push({ path, text });
    } finally {
      this.active -= 1;
    }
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
