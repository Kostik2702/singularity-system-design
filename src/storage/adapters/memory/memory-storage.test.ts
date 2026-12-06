import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '../../errors';
import type { StorageErrorCode } from '../../errors';
import { describeStorageContract } from '../contract';
import { MemoryStorage } from './memory-storage';

describeStorageContract('MemoryStorage', async () => {
  const adapter = new MemoryStorage();
  await adapter.mkdir('/work');
  return { adapter, root: '/work' };
});

async function codeOf(promise: Promise<unknown>): Promise<StorageErrorCode | 'resolved'> {
  try {
    await promise;
    return 'resolved';
  } catch (error) {
    if (!(error instanceof StorageError)) throw error;
    return error.code;
  }
}

describe('MemoryStorage.failNextWrite', () => {
  it('writeText: the old content survives, the failure is io, the next write succeeds', async () => {
    const storage = new MemoryStorage();
    await storage.writeText('/f.txt', 'old');
    storage.failNextWrite();
    expect(await codeOf(storage.writeText('/f.txt', 'new content'))).toBe('io');
    expect(await storage.readText('/f.txt')).toBe('old');
    await storage.writeText('/f.txt', 'new');
    expect(await storage.readText('/f.txt')).toBe('new');
  });

  it('writeBytes: the old content survives, the failure is io, the next write succeeds', async () => {
    const storage = new MemoryStorage();
    await storage.writeBytes('/f.bin', new Uint8Array([0x6f, 0x6c, 0x64]));
    storage.failNextWrite();
    expect(await codeOf(storage.writeBytes('/f.bin', new Uint8Array([0x6e, 0x65, 0x77])))).toBe(
      'io',
    );
    expect(await storage.readText('/f.bin')).toBe('old');
    await storage.writeBytes('/f.bin', new Uint8Array([0x6e, 0x65, 0x77]));
    expect(await storage.readText('/f.bin')).toBe('new');
  });

  it('a failed write to a new path does not create the file', async () => {
    const storage = new MemoryStorage();
    storage.failNextWrite();
    expect(await codeOf(storage.writeText('/new.txt', 'x'))).toBe('io');
    expect(await storage.exists('/new.txt')).toBe(false);
  });

  it('fails only one write, and reads and other operations do not consume the failure', async () => {
    const storage = new MemoryStorage();
    storage.failNextWrite();
    await storage.mkdir('/d');
    await storage.exists('/d');
    expect(await codeOf(storage.writeText('/d/a', 'x'))).toBe('io');
    expect(await codeOf(storage.writeText('/d/a', 'x'))).toBe('resolved');
  });
});

describe('StorageError codes', () => {
  it('not_found: reading a missing file', async () => {
    expect(await codeOf(new MemoryStorage().readText('/missing'))).toBe('not_found');
  });

  it('already_exists: mkdir over a file', async () => {
    const storage = new MemoryStorage();
    await storage.writeText('/f', 'x');
    expect(await codeOf(storage.mkdir('/f'))).toBe('already_exists');
  });

  it('not_a_directory: listing a file', async () => {
    const storage = new MemoryStorage();
    await storage.writeText('/f', 'x');
    expect(await codeOf(storage.list('/f'))).toBe('not_a_directory');
  });

  it('io: reading a directory', async () => {
    const storage = new MemoryStorage();
    await storage.mkdir('/d');
    expect(await codeOf(storage.readText('/d'))).toBe('io');
  });

  it('carries name, message and path', async () => {
    const error = await new MemoryStorage().readText('/missing').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'StorageError', code: 'not_found', path: '/missing' });
  });
});

describe('MemoryStorage delay', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('an operation takes effect only after the delay has passed in timer time', async () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage({ delayMs: 1000 });
    let done = false;
    const pending = storage.writeText('/f.txt', 'x').then(() => {
      done = true;
    });

    await vi.advanceTimersByTimeAsync(999);
    expect(done).toBe(false);
    storage.setDelay(0);
    expect(await storage.exists('/f.txt')).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(done).toBe(true);
    expect(await storage.exists('/f.txt')).toBe(true);
  });

  it('applies to reads too, and setDelay changes it for later operations', async () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    await storage.writeText('/f.txt', 'x');
    storage.setDelay(500);
    let text: string | undefined;
    const pending = storage.readText('/f.txt').then((value) => {
      text = value;
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(text).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(text).toBe('x');
  });

  it('with no delay an operation does not wait for timers', async () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    await storage.writeText('/f.txt', 'x');
    expect(await storage.readText('/f.txt')).toBe('x');
  });
});
