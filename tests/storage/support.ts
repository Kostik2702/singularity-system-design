import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage, type HeldCall } from '@/storage/testing/scripted-storage';
import { NodeFsAdapter } from './node-fs-adapter';

/** A storage for a scenario: the adapter, the root and ways to read the result past the product. */
export interface Backend {
  name: 'memory' | 'disk';
  adapter: StorageAdapter;
  /** An existing empty folder. */
  root: string;
  /** The content of a file read directly (on disk through `fs`, not through the adapter). */
  readRaw(file: string): Promise<string>;
  /** All files under a folder: relative path to text. */
  tree(dir: string): Promise<Map<string, string>>;
  cleanup(): Promise<void>;
}

const created: string[] = [];

/** Folders made and not removed; the tests check that the list is empty. */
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

/** A disk with a wrapping adapter: the same folder, with write and remove failures driven by the test. */
export async function createBackend(
  name: 'memory' | 'disk',
  wrap?: (inner: StorageAdapter) => StorageAdapter,
): Promise<Backend> {
  const base = name === 'memory' ? await createMemoryBackend() : await createDiskBackend();

  return wrap ? { ...base, adapter: wrap(base.adapter) } : base;
}

/**
 * Fails the k-th write (from 1, text and bytes counted together) counted from this call. It fails before the inner
 * storage is reached, which is what an atomic adapter promises: the old content stays.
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
 * A ScriptedStorage that counts writes of the watched file, for autosave tests. A write of that file can be held
 * (`isHolding`, `releaseNext`) or failed (`failNext`); other files go as they are.
 */
export class SchemaWriteGate extends ScriptedStorage {
  /** Attempts to write the watched file, with the text passed in. */
  attempts: string[] = [];
  /** Writes of any file that ended well: path and text. */
  done: { path: string; text: string }[] = [];
  maxActive = 0;
  /** While true, every next write of the watched file waits for `releaseNext`. */
  isHolding = false;
  private active = 0;
  private watched = '';
  private failing = 0;
  private waiting: HeldCall[] = [];

  watch(path: string): void {
    this.watched = path;
  }

  /** The next write of the watched file fails at once, without reaching the inner storage. */
  failNext(): void {
    this.failing += 1;
    this.failOn('writeText', { match: (path) => path === this.watched });
  }

  /** Lets the oldest held write go; with `fail` it fails instead of writing. */
  releaseNext(shouldFail = false): void {
    const next = this.waiting.shift();

    if (next === undefined) {
      throw new Error('no held write to release');
    }

    if (shouldFail) {
      next.fail();
    } else {
      next.release();
    }
  }

  held(): number {
    return this.waiting.length;
  }

  /** How many writes of the schema file ended. */
  schemaWrites(): string[] {
    return this.done.filter((world) => world.path === this.watched).map((world) => world.text);
  }

  override async writeText(path: string, text: string): Promise<void> {
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);

    try {
      if (path === this.watched) {
        this.attempts.push(text);

        // A failure set by failNext comes before the hold, so no hold is prepared for it
        if (this.failing > 0) {
          this.failing -= 1;
        } else if (this.isHolding) {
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
export const ISO_2 = '2026-02-03T04:05:06.000Z';

/** Parses JSON with an explicit type: expectations are typed by hand, not taken from the product code. */
export function json(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

// The value of a number text, exactly: `digits` without zeros at the end times ten to the power.
export function toExactDecimal(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([-+]?\d+))?$/.exec(text);

  if (!match) {
    throw new Error(`not a number: ${text}`);
  }

  const [, sign = '', whole = '', fraction = '', power = '0'] = match;
  let digits = BigInt(whole + fraction);

  if (digits === 0n) {
    return `${sign}0`;
  }

  let exponent = BigInt(power) - BigInt(fraction.length);

  while (digits % 10n === 0n) {
    digits /= 10n;
    exponent += 1n;
  }

  return `${sign}${digits}e${exponent}`;
}

/** Every name the mark could be seen by. */
export function expectNoMark(text: string) {
  expect(text).not.toContain('\\u0000');
  expect(text).not.toContain('\u0000');
  expect(text).not.toContain('[object Object]');
}
