import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { describeStorageContract } from '@/storage/adapters/contract';
import { MemoryStorage } from './memory-storage';
import { FakeStore, KEY, withSnapshot, dump } from './testing/fake-store';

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
