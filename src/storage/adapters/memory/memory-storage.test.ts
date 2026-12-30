import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { codeOf } from '@/storage/testing/results';
import { describeStorageContract } from '@/storage/adapters/contract';
import { SLICED_ABOVE_CHARS } from '@/storage/adapters/encode-sliced';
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
        (failure: unknown) => failure,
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
    const error = await new MemoryStorage()
      .readText('/missing')
      .catch((failure: unknown) => failure);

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
    let isDone = false;
    const pending = storage.writeText('/f.txt', 'x').then(() => {
      isDone = true;
    });

    await vi.advanceTimersByTimeAsync(999);
    expect(isDone).toBe(false);
    storage.setDelay(0);
    expect(await storage.exists('/f.txt')).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(isDone).toBe(true);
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
  shouldThrowOnSet = false;
  reads = 0;
  writes = 0;
  getItem(key: string): string | null {
    this.reads += 1;

    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.shouldThrowOnSet) {
      throw new DOMException('full', 'QuotaExceededError');
    }

    this.writes += 1;
    this.items.set(key, value);
  }
}

const KEY = 'snap';

function withSnapshot(store: FakeStore) {
  return new MemoryStorage({ snapshot: { store, key: KEY } });
}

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

  it('without a snapshot option the store is not used', async () => {
    const store = new FakeStore();
    const storage = new MemoryStorage();

    await storage.writeText('/f.txt', 'x');
    expect(store.reads + store.writes).toBe(0);
  });
});

describe('MemoryStorage snapshot cost and limits', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes the snapshot in the documented shape (version 1, base64 per file)', async () => {
    const store = new FakeStore();
    const storage = withSnapshot(store);

    await storage.mkdir('/d');
    await storage.writeText('/d/f', 'hi');
    expect(store.items.get(KEY)).toBe(
      '{"version":1,"nodes":[{"path":"/d","kind":"dir"},{"path":"/d/f","kind":"file","data":"aGk="}]}',
    );
  });

  it('encodes only the file that changed, not every file on each write', async () => {
    const encode = vi.spyOn(globalThis, 'btoa');
    const store = new FakeStore();
    const storage = withSnapshot(store);

    await storage.writeText('/a.txt', 'a');
    await storage.writeText('/b.txt', 'b');
    await storage.mkdir('/d');
    await storage.writeText('/c.txt', 'c');
    expect(encode).toHaveBeenCalledTimes(3);
  });

  it('a rewritten file is encoded again, so the snapshot never keeps the old content', async () => {
    const store = new FakeStore();
    const storage = withSnapshot(store);

    await storage.writeText('/f.txt', 'old');
    await storage.writeText('/f.txt', 'new');
    await storage.writeBytes('/g.bin', new Uint8Array([1]));
    await storage.writeBytes('/g.bin', new Uint8Array([2]));
    const restored = withSnapshot(store);

    expect(await restored.readText('/f.txt')).toBe('new');
    expect(await restored.readText('/g.bin')).toBe('\u0002');
  });

  it('files restored from a snapshot are not encoded again by the first write', async () => {
    const store = new FakeStore();
    const first = withSnapshot(store);

    await first.writeText('/a.txt', 'a');
    await first.writeText('/b.txt', 'b');
    const encode = vi.spyOn(globalThis, 'btoa');
    const second = withSnapshot(store);

    await second.writeText('/c.txt', 'c');
    expect(encode).toHaveBeenCalledTimes(1);
    const third = withSnapshot(store);

    expect(await third.readText('/a.txt')).toBe('a');
    expect(await third.readText('/b.txt')).toBe('b');
    expect(await third.readText('/c.txt')).toBe('c');
  });

  it('a reload right after a write restores every file byte for byte', async () => {
    const store = new FakeStore();
    const storage = withSnapshot(store);
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);

    await storage.mkdir('/p/empty');
    await storage.writeBytes('/p/all.bin', all);
    await storage.writeText('/p/t.txt', 'héllo — 日本語');
    await storage.writeBytes('/p/big.bin', new Uint8Array(300_000).fill(7));
    // No await between the write and the "reload": the snapshot is complete when the write resolves.
    const reloaded = withSnapshot(store);

    expect(await reloaded.list('/p')).toEqual([
      { name: 'all.bin', kind: 'file' },
      { name: 'big.bin', kind: 'file' },
      { name: 'empty', kind: 'dir' },
      { name: 't.txt', kind: 'file' },
    ]);
    expect(await reloaded.readText('/p/t.txt')).toBe('héllo — 日本語');
    expect(await reloaded.readText('/p/all.bin')).toBe(new TextDecoder().decode(all));
    expect(await reloaded.readText('/p/big.bin')).toBe('\u0007'.repeat(300_000));
  });

  describe('the estimate and the limit', () => {
    const LIMIT = 10 * 1024 * 1024;
    // Hand count: 40 envelope + per node (path length + 40) + 4 * ceil(bytes / 3) per file.
    //   '/d' 42, '/d/a.bin' (1 byte) 8 + 40 + 4 = 52, '/b' (3k bytes) 2 + 40 + 4k  ->  176 + 4k.
    // 176 + 4k = 10 Mi at k = 2 621 396.
    const AT_LIMIT_BYTES = 3 * ((LIMIT - 176) / 4);

    async function layout(store: FakeStore): Promise<MemoryStorage> {
      const storage = withSnapshot(store);

      await storage.mkdir('/d');
      await storage.writeBytes('/d/a.bin', new Uint8Array([1]));

      return storage;
    }

    it('a state estimated at exactly 10 Mi characters is written', async () => {
      expect(Number.isInteger(AT_LIMIT_BYTES)).toBe(true);
      const store = new FakeStore();
      const storage = await layout(store);
      const writes = store.writes;

      await storage.writeBytes('/b', new Uint8Array(AT_LIMIT_BYTES));
      expect(store.writes).toBe(writes + 1);
      expect((await withSnapshot(store).readBytes('/b')).length).toBe(AT_LIMIT_BYTES);
    });

    it('the same estimate with fewer bytes (the last base64 group is rounded up) is written too', async () => {
      const store = new FakeStore();
      const storage = await layout(store);
      const writes = store.writes;

      await storage.writeBytes('/b', new Uint8Array(AT_LIMIT_BYTES - 2));
      expect(store.writes).toBe(writes + 1);
    });

    it('one byte more (estimate 10 Mi + 4) is refused with io: memory, snapshot and store stay as they were', async () => {
      const store = new FakeStore();
      const storage = await layout(store);
      const snapshotBefore = store.items.get(KEY);
      const writes = store.writes;
      const failure = await storage.writeBytes('/b', new Uint8Array(AT_LIMIT_BYTES + 1)).then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(failure).toBeInstanceOf(StorageError);
      expect(failure).toMatchObject({ code: 'io' });
      expect(await storage.exists('/b')).toBe(false);
      expect(store.items.get(KEY)).toBe(snapshotBefore);
      expect(store.writes).toBe(writes);
    });

    it('putFile over a file whose base64 is cached counts and writes the new content', async () => {
      const store = new FakeStore();
      const storage = withSnapshot(store);

      await storage.writeText('/f.txt', 'old');
      await storage.putFile('/f.txt', 'new-content');
      await storage.writeText('/g.txt', 'g');
      const restored = withSnapshot(store);

      expect(await restored.readText('/f.txt')).toBe('new-content');
      expect(await restored.readText('/g.txt')).toBe('g');
    });

    it('putFile over a small cached file with a huge text puts the estimate over the limit', async () => {
      const store = new FakeStore();
      const storage = withSnapshot(store);

      await storage.writeText('/f.txt', 'small');
      await storage.putFile('/f.txt', 'x'.repeat(AT_LIMIT_BYTES + 300));
      const writes = store.writes;

      await expect(storage.writeText('/g.txt', 'g')).rejects.toMatchObject({ code: 'io' });
      expect(store.writes).toBe(writes);
    });
  });

  describe('after setItem threw', () => {
    async function openRefusing() {
      const store = new FakeStore();
      const storage = withSnapshot(store);

      await storage.writeText('/a.txt', 'a');
      await storage.writeText('/z.txt', 'zzzzzz');
      store.shouldThrowOnSet = true;
      const stringify = vi.spyOn(JSON, 'stringify');

      return { store, storage, stringify };
    }

    it('the same or a larger estimate is not encoded again and is refused as before', async () => {
      const { store, storage, stringify } = await openRefusing();

      await expect(storage.writeText('/b.txt', 'bb')).rejects.toMatchObject({ code: 'io' });
      expect(stringify).toHaveBeenCalledTimes(1);

      const memory = await dump(storage);
      const snapshotBefore = store.items.get(KEY);

      for (const retry of [
        () => storage.writeText('/b.txt', 'bb'),
        () => storage.writeText('/b.txt', 'bbbbbbbbbbbb'),
        () => storage.mkdir('/n/m/k'),
      ]) {
        const failure = await retry().then(
          () => undefined,
          (error: unknown) => error,
        );

        expect(failure).toBeInstanceOf(StorageError);
        expect(failure).toMatchObject({ code: 'io' });
      }

      expect(stringify).toHaveBeenCalledTimes(1);
      expect(await dump(storage)).toEqual(memory);
      expect(store.items.get(KEY)).toBe(snapshotBefore);
      expect(store.writes).toBe(2);
    });

    it('a smaller estimate is encoded and written again', async () => {
      const { store, storage, stringify } = await openRefusing();

      await expect(storage.writeText('/b.txt', 'bb')).rejects.toMatchObject({ code: 'io' });
      store.shouldThrowOnSet = false;
      // The store has room again, but the state is still as large as when it refused: not tried
      await expect(storage.writeText('/b.txt', 'bb')).rejects.toMatchObject({ code: 'io' });
      expect(stringify).toHaveBeenCalledTimes(1);

      await storage.remove('/z.txt');
      expect(stringify).toHaveBeenCalledTimes(2);
      expect(await withSnapshot(store).exists('/z.txt')).toBe(false);

      await storage.writeText('/b.txt', 'bb');
      expect(stringify).toHaveBeenCalledTimes(3);
      expect(await withSnapshot(store).readText('/b.txt')).toBe('bb');
    });

    it('a smaller estimate that setItem refuses again is encoded once and remembered at the new, lower size', async () => {
      const { storage, stringify } = await openRefusing();

      await expect(storage.writeText('/b.txt', 'bb')).rejects.toMatchObject({ code: 'io' });
      await expect(storage.remove('/z.txt')).rejects.toMatchObject({ code: 'io' });
      expect(stringify).toHaveBeenCalledTimes(2);
      await expect(storage.remove('/z.txt')).rejects.toMatchObject({ code: 'io' });
      expect(stringify).toHaveBeenCalledTimes(2);
      expect(await storage.exists('/z.txt')).toBe(true);
    });
  });

  it('a failed write encodes nothing and leaves the snapshot as it was', async () => {
    const store = new FakeStore();
    const storage = withSnapshot(store);

    await storage.writeText('/a.txt', 'a');
    const before = store.items.get(KEY);
    const encode = vi.spyOn(globalThis, 'btoa');

    storage.failNextWrite('.json');
    await expect(storage.writeText('/x.json', 'x')).rejects.toBeInstanceOf(StorageError);
    expect(encode).not.toHaveBeenCalled();
    expect(store.items.get(KEY)).toBe(before);
  });
});

/** Every path with its kind and text, in list order: what a reader of the storage can tell. */
async function dump(storage: MemoryStorage, dir = '/'): Promise<string[]> {
  const lines: string[] = [];

  for (const entry of await storage.list(dir)) {
    const path = storage.join(dir, entry.name);

    if (entry.kind === 'dir') {
      lines.push(`d ${path}`, ...(await dump(storage, path)));
    } else {
      lines.push(`f ${path} ${await storage.readText(path)}`);
    }
  }

  return lines;
}

// Base64 of this many bytes is over SNAPSHOT_MAX_CHARS (10 Mi characters).
const OVER_LIMIT_BYTES = 8_000_000;

const mutations: [string, (storage: MemoryStorage) => Promise<void>][] = [
  ['writeText: new file', (storage) => storage.writeText('/d/new.txt', 'new')],
  ['writeText: overwrite', (storage) => storage.writeText('/d/f.txt', 'changed')],
  ['writeBytes: new file', (storage) => storage.writeBytes('/d/new.bin', new Uint8Array([9, 8]))],
  ['writeBytes: overwrite', (storage) => storage.writeBytes('/d/f.txt', new Uint8Array([7]))],
  ['mkdir: new nested folders', (storage) => storage.mkdir('/n/m')],
  ['remove: file', (storage) => storage.remove('/d/f.txt')],
  ['remove: folder with content', (storage) => storage.remove('/d')],
  ['removeEmptyDir: empty folder', (storage) => storage.removeEmptyDir('/empty')],
];

/** Each way the snapshot can fail to be written: `trip` makes the next snapshot impossible, `heal` undoes it. */
const refusals: [
  string,
  {
    trip: (store: FakeStore, storage: MemoryStorage) => Promise<void>;
    heal: (store: FakeStore, storage: MemoryStorage) => Promise<void>;
  },
][] = [
  [
    'setItem throws',
    {
      // After a refusal the same estimate is not encoded again, so the cause is gone only for a smaller state:
      // the pad exists while `setItem` throws and its removal is the relief.
      trip: async (store, storage) => {
        await storage.writeText('/pad.txt', 'p'.repeat(600));
        store.shouldThrowOnSet = true;
      },
      heal: async (store, storage) => {
        store.shouldThrowOnSet = false;
        await storage.remove('/pad.txt');
      },
    },
  ],
  [
    'estimate over the limit',
    {
      trip: (_store, storage) => storage.putFile('/zz/big.json', 'x'.repeat(OVER_LIMIT_BYTES)),
      heal: (_store, storage) => storage.remove('/zz'),
    },
  ],
];

async function seeded(): Promise<{ store: FakeStore; storage: MemoryStorage }> {
  const store = new FakeStore();
  const storage = withSnapshot(store);

  await storage.mkdir('/d');
  await storage.mkdir('/empty');
  await storage.writeText('/d/f.txt', 'original');
  await storage.writeText('/d/g.txt', 'other');

  return { store, storage };
}

describe('MemoryStorage: an operation whose snapshot is not written is taken back', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe.each(refusals)('%s', (_refusal, { trip, heal }) => {
    it.each(mutations)(
      '%s: rejects with io, memory and the old snapshot are as before',
      async (_name, mutate) => {
        const { store, storage } = await seeded();

        await trip(store, storage);
        const memoryBefore = await dump(storage);
        const snapshotBefore = store.items.get(KEY);
        const setItems = store.writes;

        const failure = await mutate(storage).then(
          () => undefined,
          (error: unknown) => error,
        );

        expect(failure).toBeInstanceOf(StorageError);
        expect((failure as StorageError).code).toBe('io');
        expect(await dump(storage)).toEqual(memoryBefore);
        expect(store.items.get(KEY)).toBe(snapshotBefore);
        expect(store.writes).toBe(setItems);
      },
    );

    it.each(mutations)(
      '%s: after the cause is gone the same call goes through and reaches the snapshot',
      async (_name, mutate) => {
        const { store, storage } = await seeded();

        await trip(store, storage);
        await expect(mutate(storage)).rejects.toBeInstanceOf(StorageError);
        await heal(store, storage);

        await mutate(storage);

        const reference = (await seeded()).storage;

        await mutate(reference);
        expect(await dump(storage)).toEqual(await dump(reference));
        expect(await dump(withSnapshot(store))).toEqual(await dump(reference));
      },
    );

    it('a rejected overwrite leaves no stale base64: the next write of the file is encoded from its own bytes', async () => {
      const { store, storage } = await seeded();

      await trip(store, storage);
      await expect(storage.writeText('/d/f.txt', 'rejected')).rejects.toBeInstanceOf(StorageError);
      await heal(store, storage);
      await storage.writeText('/d/f.txt', 'accepted');
      expect(await withSnapshot(store).readText('/d/f.txt')).toBe('accepted');
      await storage.writeText('/d/g.txt', 'again');
      expect(await withSnapshot(store).readText('/d/f.txt')).toBe('accepted');
    });

    it('a rejected call is in the log like an injected failure; a validation error keeps its own code', async () => {
      const { store, storage } = await seeded();

      await trip(store, storage);
      storage.startLog();
      await expect(storage.writeText('/d/new.txt', 'n')).rejects.toBeInstanceOf(StorageError);
      await expect(storage.mkdir('/n')).rejects.toBeInstanceOf(StorageError);
      expect(storage.takeLog()).toEqual([
        { op: 'writeText', path: '/d/new.txt' },
        { op: 'mkdir', path: '/n' },
      ]);
      // A validation failure is still told by its own code, not by the snapshot
      await expect(storage.removeEmptyDir('/d')).rejects.toMatchObject({ code: 'not_empty' });
    });

    it('reads, exists and list are not affected', async () => {
      const { store, storage } = await seeded();

      await trip(store, storage);
      expect(await storage.readText('/d/f.txt')).toBe('original');
      expect(await storage.exists('/d')).toBe(true);
      expect(await storage.list('/d')).toHaveLength(2);
    });
  });

  it('an estimate over the limit is neither encoded nor sent to the store', async () => {
    const { store, storage } = await seeded();

    await storage.putFile('/zz/c.json', 'x'.repeat(OVER_LIMIT_BYTES));
    const writes = store.writes;
    const encode = vi.spyOn(globalThis, 'btoa');

    await expect(storage.writeText('/next.txt', 'next')).rejects.toBeInstanceOf(StorageError);
    expect(encode).not.toHaveBeenCalled();
    expect(store.writes).toBe(writes);
  });

  it('removing the big file is accepted: the state after the call fits', async () => {
    const { store, storage } = await seeded();

    await storage.putFile('/zz/c.json', 'x'.repeat(OVER_LIMIT_BYTES));
    await expect(storage.writeText('/a.txt', 'a')).rejects.toBeInstanceOf(StorageError);
    await storage.remove('/zz');
    await storage.writeText('/a.txt', 'a');
    const restored = withSnapshot(store);

    expect(await restored.readText('/a.txt')).toBe('a');
    expect(await restored.exists('/zz')).toBe(false);
  });

  it('a validation error keeps its own code and does not reach the store', async () => {
    const { store, storage } = await seeded();
    const writes = store.writes;

    await expect(storage.writeText('/missing/f.txt', 'x')).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(store.writes).toBe(writes);
  });

  it('control: with room in the store every operation is accepted', async () => {
    const { store, storage } = await seeded();

    for (const [, mutate] of mutations.slice(0, 5)) {
      await mutate(storage);
    }

    expect(store.shouldThrowOnSet).toBe(false);
    expect(await dump(withSnapshot(store))).toEqual(await dump(storage));
  });

  it('without a snapshot a write of any size is accepted and nothing is taken back', async () => {
    const storage = new MemoryStorage();

    await storage.writeText('/big.txt', 'x'.repeat(OVER_LIMIT_BYTES));
    expect((await storage.readText('/big.txt')).length).toBe(OVER_LIMIT_BYTES);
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

describe('MemoryStorage: a long text (NFR-21b)', () => {
  // 12 Mi characters of 2 and 3 bytes: the encoding of it is longer than one slice (ASCII alone is too quick)
  const long = 'я€'.repeat(6 << 20);

  /** True when a timer of the page ran while `write` was pending: the main thread was given back in between. */
  async function threadGivenBack(write: () => Promise<void>): Promise<boolean> {
    let isDone = false;
    let hasRun = false;

    setTimeout(() => {
      hasRun = !isDone;
    }, 0);

    await write();
    isDone = true;

    return hasRun;
  }

  it('gives the main thread back while a long text is encoded, never for a short one', async () => {
    const storage = new MemoryStorage();

    expect(await threadGivenBack(() => storage.writeText('/long.txt', long))).toBe(true);
    const short = 'x'.repeat(SLICED_ABOVE_CHARS);

    expect(await threadGivenBack(() => storage.writeText('/short.txt', short))).toBe(false);
    expect(await storage.readText('/long.txt')).toBe(long);
    expect(await storage.readText('/short.txt')).toBe(short);
  });

  it('two writes of one path, the long one first: the second stays on the disk', async () => {
    const storage = new MemoryStorage();

    await Promise.all([storage.writeText('/f.txt', long), storage.writeText('/f.txt', 'second')]);
    expect(await storage.readText('/f.txt')).toBe('second');
  });

  it('the short one first, the long one second: the long one stays', async () => {
    const storage = new MemoryStorage();

    await Promise.all([storage.writeText('/f.txt', 'first'), storage.writeText('/f.txt', long)]);
    expect(await storage.readText('/f.txt')).toBe(long);
  });

  it('a write of another path does not wait for the long one', async () => {
    const storage = new MemoryStorage();
    const slow = storage.writeText('/a.txt', long);

    await storage.writeText('/b.txt', 'quick');
    // `list` of the folder: a read of '/a.txt' itself would wait for the write
    expect((await storage.list('/')).map((entry) => entry.name)).toEqual(['b.txt']);
    await slow;
    expect(await storage.exists('/a.txt')).toBe(true);
  });

  it('the log keeps one writeText per call, in the order of the calls', async () => {
    const storage = new MemoryStorage();

    storage.startLog();
    await Promise.all([storage.writeText('/f.txt', long), storage.writeText('/f.txt', 'second')]);
    expect(storage.takeLog()).toEqual([
      { op: 'writeText', path: '/f.txt' },
      { op: 'writeText', path: '/f.txt' },
    ]);
  });

  it('with a delay the order is the same', async () => {
    const storage = new MemoryStorage({ delayMs: 5 });

    await Promise.all([storage.writeText('/f.txt', long), storage.writeText('/f.txt', 'second')]);
    expect(await storage.readText('/f.txt')).toBe('second');
  });

  it('a failure after a long text: the file stays as it was, the caller sees io, the next write goes through', async () => {
    const storage = new MemoryStorage();

    await storage.writeText('/f.txt', 'old');
    storage.failNextWrite('/f.txt');
    const failed = codeOf(storage.writeText('/f.txt', long));
    const next = storage.writeText('/f.txt', 'next');

    expect(await failed).toBe('io');
    await next;
    expect(await storage.readText('/f.txt')).toBe('next');
  });

  it('a failure alone leaves the old content', async () => {
    const storage = new MemoryStorage();

    await storage.writeText('/f.txt', 'old');
    storage.failNextWrite();
    expect(await codeOf(storage.writeText('/f.txt', long))).toBe('io');
    expect(await storage.readText('/f.txt')).toBe('old');
  });
});

describe('MemoryStorage: the changes of one path go in the order of the calls (SSD-618)', () => {
  // 1 Mi characters and a little more: longer than the threshold of the sliced encoding, so the write is pending
  const long = 'я€'.repeat((1 << 19) + 1000);
  const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

  async function newStorage(options?: { delayMs?: number }): Promise<MemoryStorage> {
    const storage = new MemoryStorage(options);

    await storage.mkdir('/w');

    return storage;
  }

  it('a long writeText, then writeBytes of the same path: the bytes stay', async () => {
    const storage = await newStorage();

    await Promise.all([
      storage.writeText('/w/c.json', long),
      storage.writeBytes('/w/c.json', bytesOf('bytes')),
    ]);
    expect(await storage.readText('/w/c.json')).toBe('bytes');
  });

  it('a long writeText, then remove: the file is gone', async () => {
    const storage = await newStorage();

    await storage.writeText('/w/c.json', 'old');
    await Promise.all([storage.writeText('/w/c.json', long), storage.remove('/w/c.json')]);
    expect(await storage.exists('/w/c.json')).toBe(false);
  });

  it('remove right after a long writeText of a new file: the write was first, so the file is gone', async () => {
    const storage = await newStorage();
    const write = storage.writeText('/w/new.json', long);

    await storage.remove('/w/new.json');
    await write;
    expect(await storage.exists('/w/new.json')).toBe(false);
  });

  it('write, remove, write again, all without await: the last one stays', async () => {
    const storage = await newStorage();

    await Promise.all([
      storage.writeText('/w/c.json', long),
      storage.remove('/w/c.json'),
      storage.writeBytes('/w/c.json', bytesOf('last')),
    ]);
    expect(await storage.readText('/w/c.json')).toBe('last');
  });

  it('a long writeText, then mkdir of the same path: refused, the file was there first', async () => {
    const storage = await newStorage();
    const [, made] = await Promise.all([
      storage.writeText('/w/c.json', long),
      codeOf(storage.mkdir('/w/c.json')),
    ]);

    expect(made).toBe('already_exists');
    expect(await storage.readText('/w/c.json')).toBe(long);
  });

  it('a long writeText, then removeEmptyDir of the same path: it is a file by then', async () => {
    const storage = await newStorage();
    const [, removed] = await Promise.all([
      storage.writeText('/w/c.json', long),
      codeOf(storage.removeEmptyDir('/w/c.json')),
    ]);

    expect(removed).toBe('not_a_directory');
    expect(await storage.readText('/w/c.json')).toBe(long);
  });

  it('other spellings of the path are the same path: a double and a trailing slash', async () => {
    const storage = await newStorage();

    await Promise.all([
      storage.writeText('//w//c.json', long),
      storage.writeBytes('/w/c.json/', bytesOf('bytes')),
    ]);
    expect(await storage.readText('/w/c.json')).toBe('bytes');
  });

  it('mkdir and removeEmptyDir with a double or trailing slash work on the normalised key, as for /work/p', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/work//p');
    await storage.mkdir('/work/p/');
    expect((await storage.list('/work')).map((entry) => entry.name)).toEqual(['p']);
    await storage.removeEmptyDir('/work/p/');
    expect(await storage.exists('/work/p')).toBe(false);
    await storage.mkdir('/work/p');
    await storage.removeEmptyDir('/work//p');
    expect(await storage.exists('/work/p')).toBe(false);
  });

  it('mkdir and removeEmptyDir queue behind a long write of the same path spelled with extra slashes', async () => {
    const storage = await newStorage();
    const [, made] = await Promise.all([
      storage.writeText('/w/c.json', long),
      codeOf(storage.mkdir('/w//c.json/')),
    ]);

    expect(made).toBe('already_exists');
    const [, removed] = await Promise.all([
      storage.writeText('/w/d.json', long),
      codeOf(storage.removeEmptyDir('/w//d.json/')),
    ]);

    expect(removed).toBe('not_a_directory');
  });

  it('a read called right after a short write, without awaiting it, sees the new content', async () => {
    const storage = await newStorage();
    const write = storage.writeText('/w/s.txt', 'new');

    expect(await storage.readText('/w/s.txt')).toBe('new');
    await write;
  });

  it('the bytes are copied at the call: a buffer the caller reuses after it does not change the write', async () => {
    const storage = await newStorage();
    const behind = bytesOf('abc');
    const pending = storage.writeText('/w/d.bin', long);
    const write = storage.writeBytes('/w/d.bin', behind);

    behind.fill(0);
    await Promise.all([pending, write]);
    expect(await storage.readText('/w/d.bin')).toBe('abc');
  });

  it('a read of the path waits for the long write called before it; a read of another path does not', async () => {
    const storage = await newStorage();

    await storage.writeText('/w/other.txt', 'other');
    const write = storage.writeText('/w/c.json', long);

    expect(await storage.readText('/w/other.txt')).toBe('other');
    expect(await storage.readText('/w/c.json')).toBe(long);
    await write;
    const second = storage.writeText('/w/c.json', `${long}x`);

    expect(await storage.exists('/w/c.json')).toBe(true);
    expect((await storage.readBytes('/w/c.json')).length).toBe(bytesOf(`${long}x`).length);
    await second;
  });

  it('a failed long write does not hold the changes after it: remove and write go through', async () => {
    const storage = await newStorage();

    await storage.writeText('/w/c.json', 'old');
    storage.failNextWrite('/w/c.json');
    const failed = codeOf(storage.writeText('/w/c.json', long));
    const removed = storage.remove('/w/c.json');
    const rewritten = storage.writeBytes('/w/c.json', bytesOf('after'));

    expect(await failed).toBe('io');
    await Promise.all([removed, rewritten]);
    expect(await storage.readText('/w/c.json')).toBe('after');
  });

  it('a failed change of any kind does not hold the next one', async () => {
    const storage = await newStorage();
    const missing = codeOf(storage.remove('/w/none'));
    const made = storage.writeText('/w/none', 'x');
    const emptyOf = codeOf(storage.removeEmptyDir('/w/none'));

    expect(await missing).toBe('not_found');
    await made;
    expect(await emptyOf).toBe('not_a_directory');
    expect(await storage.readText('/w/none')).toBe('x');
  });

  it('the log keeps one entry per call, in the order of the calls', async () => {
    const storage = await newStorage();

    storage.startLog();
    await Promise.all([
      storage.writeText('/w/c.json', long),
      storage.writeBytes('/w/c.json', bytesOf('b')),
      storage.remove('/w/c.json'),
    ]);
    expect(storage.takeLog()).toEqual([
      { op: 'writeText', path: '/w/c.json' },
      { op: 'writeBytes', path: '/w/c.json' },
      { op: 'remove', path: '/w/c.json' },
    ]);
  });

  it('with a delay the order is the same', async () => {
    // 12 Mi characters: the encoding is slower than the delay, so the long write really is still pending
    const huge = 'я€'.repeat(6 << 20);
    const storage = await newStorage({ delayMs: 5 });

    await Promise.all([
      storage.writeText('/w/c.json', huge),
      storage.writeBytes('/w/c.json', bytesOf('bytes')),
    ]);
    expect(await storage.readText('/w/c.json')).toBe('bytes');
    await Promise.all([storage.writeText('/w/c.json', huge), storage.remove('/w/c.json')]);
    expect(await storage.exists('/w/c.json')).toBe(false);
  });

  it('with a snapshot a failed commit takes back its change only and the chain goes on', async () => {
    const values = new Map<string, string>();
    const store = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const storage = new MemoryStorage({ snapshot: { store, key: 's' } });

    await storage.mkdir('/w');
    const big = bytesOf('z'.repeat(8 * 1024 * 1024));
    const refused = codeOf(storage.writeBytes('/w/big.bin', big));
    const next = storage.writeBytes('/w/small.bin', bytesOf('s'));

    expect(await refused).toBe('io');
    await next;
    expect(await storage.exists('/w/big.bin')).toBe(false);
    expect(await storage.readText('/w/small.bin')).toBe('s');
  });
});
