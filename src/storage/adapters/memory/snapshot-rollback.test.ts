import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { MemoryStorage } from './memory-storage';
import { FakeStore, KEY, withSnapshot, dump } from './testing/fake-store';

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
