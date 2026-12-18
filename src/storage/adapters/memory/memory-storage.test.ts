import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '../../errors';
import { codeOf } from '../../testing/results';
import { describeStorageContract } from '../contract';
import { MemoryStorage } from './memory-storage';

describeStorageContract('MemoryStorage', async () => {
  const adapter = new MemoryStorage();
  await adapter.mkdir('/work');
  return { adapter, root: '/work' };
});

describe('MemoryStorage.remove: the root', () => {
  it.each([['/'], ['//'], ['']])(
    'remove(%j) is refused with io and leaves every node in place',
    async (spelling) => {
      const storage = new MemoryStorage();
      await storage.mkdir('/d');
      await storage.writeText('/d/f.txt', 'keep');
      await storage.writeText('/top.txt', 'top');
      const error = await storage.remove(spelling).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(StorageError);
      expect((error as StorageError).code).toBe('io');
      expect((error as StorageError).message).toBe('Cannot remove the root');
      expect(await storage.readText('/d/f.txt')).toBe('keep');
      expect(await storage.readText('/top.txt')).toBe('top');
      expect((await storage.list('/')).map((entry) => entry.name)).toEqual(['d', 'top.txt']);
    },
  );

  it('control: a child of the root is removable, so the refusal is specific to the root', async () => {
    const storage = new MemoryStorage();
    await storage.writeText('/top.txt', 'top');
    await storage.remove('/top.txt');
    expect(await storage.exists('/top.txt')).toBe(false);
  });
});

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

class FakeStore {
  readonly items = new Map<string, string>();
  throwOnSet = false;
  reads = 0;
  writes = 0;
  getItem(key: string): string | null {
    this.reads += 1;
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.throwOnSet) throw new DOMException('full', 'QuotaExceededError');
    this.writes += 1;
    this.items.set(key, value);
  }
}

const KEY = 'snap';
const withSnapshot = (store: FakeStore) => new MemoryStorage({ snapshot: { store, key: KEY } });

describeStorageContract('MemoryStorage with snapshot', async () => {
  const adapter = withSnapshot(new FakeStore());
  await adapter.mkdir('/work');
  return { adapter, root: '/work' };
});

describe('MemoryStorage snapshot', () => {
  it('restores text, bytes and folders in a new instance', async () => {
    const store = new FakeStore();
    const first = withSnapshot(store);
    await first.mkdir('/a/b');
    await first.writeText('/a/t.txt', 'héllo');
    await first.writeBytes('/a/b/x.bin', new Uint8Array([0, 1, 254, 255]));
    const second = withSnapshot(store);
    expect(await second.readText('/a/t.txt')).toBe('héllo');
    expect(await second.list('/a/b')).toEqual([{ name: 'x.bin', kind: 'file' }]);
    await second.mkdir('/empty');
    expect(await withSnapshot(store).exists('/empty')).toBe(true);
  });

  it('a removal reaches the snapshot', async () => {
    const store = new FakeStore();
    const first = withSnapshot(store);
    await first.mkdir('/a');
    await first.writeText('/a/t.txt', 'x');
    await first.remove('/a');
    const second = withSnapshot(store);
    expect(await second.exists('/a')).toBe(false);
    expect(await second.exists('/a/t.txt')).toBe(false);
  });

  it('a failed write leaves the snapshot unchanged', async () => {
    const store = new FakeStore();
    const first = withSnapshot(store);
    await first.writeText('/f.txt', 'old');
    const before = store.items.get(KEY);
    first.failNextWrite();
    await expect(first.writeText('/f.txt', 'new')).rejects.toBeInstanceOf(StorageError);
    expect(store.items.get(KEY)).toBe(before);
  });

  const goodNodes = [
    { path: '/d', kind: 'dir' },
    { path: '/d/ok.txt', kind: 'file', data: 'aGk=' },
  ];

  it.each([
    ['not JSON', '{oops'],
    ['another version', JSON.stringify({ version: 2, nodes: goodNodes })],
    [
      'a good node followed by a bad one',
      JSON.stringify({ version: 1, nodes: [...goodNodes, { path: '/f', kind: 'file', data: 5 }] }),
    ],
    ['wrong shape', JSON.stringify({ version: 1, nodes: 'x' })],
    ['a bad node', JSON.stringify({ version: 1, nodes: [{ path: '/f', kind: 'file', data: 5 }] })],
    [
      'bad base64',
      JSON.stringify({ version: 1, nodes: [{ path: '/f', kind: 'file', data: '%%%' }] }),
    ],
    ['null', 'null'],
  ])('%s in the snapshot gives an empty storage', async (_name, raw) => {
    const store = new FakeStore();
    store.items.set(KEY, raw);
    const storage = withSnapshot(store);
    expect(await storage.list('/')).toEqual([]);
    await storage.writeText('/ok.txt', 'fine');
    expect(await storage.readText('/ok.txt')).toBe('fine');
  });

  it('a full store does not fail the write; memory keeps the data', async () => {
    const store = new FakeStore();
    store.throwOnSet = true;
    const storage = withSnapshot(store);
    await storage.writeText('/f.txt', 'x');
    await storage.mkdir('/d');
    expect(await storage.readText('/f.txt')).toBe('x');
    await storage.remove('/d');
  });

  it('without a snapshot option the store is not used', async () => {
    const store = new FakeStore();
    const storage = new MemoryStorage();
    await storage.writeText('/f.txt', 'x');
    expect(store.reads + store.writes).toBe(0);
  });
});

describe('MemoryStorage.failNextWrite(pathSuffix)', () => {
  it('fails only a write whose path ends with the suffix and keeps the failure pending for others', async () => {
    const storage = new MemoryStorage();
    await storage.mkdir('/schemas');
    storage.failNextWrite('.contracts.json');
    await storage.writeText('/schemas/a.json', 'S');
    expect(await storage.readText('/schemas/a.json')).toBe('S');
    expect(await codeOf(storage.writeText('/schemas/a.contracts.json', 'C'))).toBe('io');
    expect(await storage.exists('/schemas/a.contracts.json')).toBe(false);
    await storage.writeText('/schemas/a.contracts.json', 'C');
    expect(await storage.readText('/schemas/a.contracts.json')).toBe('C');
  });

  it('applies to writeBytes too', async () => {
    const storage = new MemoryStorage();
    storage.failNextWrite('.bin');
    expect(await codeOf(storage.writeBytes('/x.bin', new Uint8Array([1])))).toBe('io');
  });

  it('a suffix that no write matches never fails anything', async () => {
    const storage = new MemoryStorage();
    storage.failNextWrite('.contracts.json');
    await storage.writeText('/a.json', 'x');
    await storage.writeText('/b.json', 'x');
    expect(await storage.readText('/b.json')).toBe('x');
  });
});

describe('MemoryStorage.putFile', () => {
  it('creates the folders and the file', async () => {
    const storage = new MemoryStorage();
    await storage.putFile('/p/schemas/a.contracts.json', 'big');
    expect(await storage.readText('/p/schemas/a.contracts.json')).toBe('big');
    expect(await storage.list('/p')).toEqual([{ name: 'schemas', kind: 'dir' }]);
  });

  it('replaces an existing file', async () => {
    const storage = new MemoryStorage();
    await storage.putFile('/a.txt', 'one');
    await storage.putFile('/a.txt', 'two');
    expect(await storage.readText('/a.txt')).toBe('two');
  });

  it('writes no snapshot', async () => {
    const store = new FakeStore();
    const storage = withSnapshot(store);
    await storage.putFile('/d/f.txt', 'x');
    expect(store.writes).toBe(0);
    expect(await storage.readText('/d/f.txt')).toBe('x');
  });

  it('ignores the injected failure (and leaves it pending), the delay and the log', async () => {
    vi.useFakeTimers();
    try {
      const storage = new MemoryStorage({ delayMs: 500 });
      storage.startLog();
      storage.failNextWrite();
      await storage.putFile('/f.txt', 'x');
      expect(storage.takeLog()).toEqual([]);
      const pending = codeOf(storage.writeText('/g.txt', 'y'));
      await vi.advanceTimersByTimeAsync(500);
      expect(await pending).toBe('io');
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a path under a file, onto a folder and the root', async () => {
    const storage = new MemoryStorage();
    await storage.writeText('/f.txt', 'x');
    await storage.mkdir('/d');
    expect(await codeOf(storage.putFile('/f.txt/a', 'x'))).toBe('not_a_directory');
    expect(await codeOf(storage.putFile('/d', 'x'))).toBe('io');
    expect(await codeOf(storage.putFile('/', 'x'))).toBe('io');
    expect(await storage.exists('/f.txt/a')).toBe(false);
  });
});

describe('MemoryStorage log', () => {
  it('records nothing before startLog', async () => {
    const storage = new MemoryStorage();
    await storage.writeText('/a.txt', 'x');
    await storage.readText('/a.txt');
    expect(storage.takeLog()).toEqual([]);
    storage.startLog();
    expect(storage.takeLog()).toEqual([]);
  });

  it('takeLog returns every operation with its path in order and empties the log', async () => {
    const storage = new MemoryStorage();
    await storage.mkdir('/d');
    storage.startLog();
    await storage.writeText('/d/a.txt', 'x');
    await storage.writeBytes('/d/b.bin', new Uint8Array([1]));
    await storage.readText('/d/a.txt');
    await storage.exists('/d/a.txt');
    await storage.list('/d');
    await storage.mkdir('/e');
    await storage.removeEmptyDir('/e');
    await storage.remove('/d/a.txt');
    expect(storage.takeLog()).toEqual([
      { op: 'writeText', path: '/d/a.txt' },
      { op: 'writeBytes', path: '/d/b.bin' },
      { op: 'readText', path: '/d/a.txt' },
      { op: 'exists', path: '/d/a.txt' },
      { op: 'list', path: '/d' },
      { op: 'mkdir', path: '/e' },
      { op: 'removeEmptyDir', path: '/e' },
      { op: 'remove', path: '/d/a.txt' },
    ]);
    expect(storage.takeLog()).toEqual([]);
    await storage.readText('/d/b.bin');
    expect(storage.takeLog()).toEqual([{ op: 'readText', path: '/d/b.bin' }]);
  });

  it('records a failed operation too', async () => {
    const storage = new MemoryStorage();
    storage.startLog();
    await codeOf(storage.readText('/missing'));
    expect(storage.takeLog()).toEqual([{ op: 'readText', path: '/missing' }]);
  });
});
