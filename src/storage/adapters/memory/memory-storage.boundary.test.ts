// Boundary cases of the snapshot size estimate and the remembered refusal. Expectations are counted by hand:
// estimate = 40 (envelope) + sum over nodes of (path length + 40) + sum over files of 4 * ceil(bytes / 3);
// the limit is 10 Mi = 10 485 760 characters; at the limit the snapshot is written, one character above it is refused.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { MemoryStorage } from './memory-storage';

const LIMIT = 10 * 1024 * 1024;

// Cases B, B2 and C write and reload a file at the limit (about 7.8 MB of bytes). Their time is the storage's own
// base64 encoding and decoding, one pass per write or reload, with no pauses; every pass is checked, so none can go.
// On a slow or busy machine they took up to 6.7 s, over the default 5 s; throttled to the slow cores, up to 51 s.
vi.setConfig({ testTimeout: 60_000 });

class Store {
  readonly items = new Map<string, string>();
  throwOnSet = false;
  writes = 0;
  readonly thrown: unknown[] = [];
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.throwOnSet) {
      const error = new DOMException('full', 'QuotaExceededError');

      this.thrown.push(error);

      throw error;
    }

    this.writes += 1;
    this.items.set(key, value);
  }
}

const KEY = 'k703';

function open(store: Store) {
  return new MemoryStorage({ snapshot: { store, key: KEY } });
}

async function dump(storage: MemoryStorage, dir = '/'): Promise<string[]> {
  const lines: string[] = [];

  for (const entry of await storage.list(dir)) {
    const path = storage.join(dir, entry.name);

    if (entry.kind === 'dir') {
      lines.push(`d ${path}`, ...(await dump(storage, path)));
    } else {
      lines.push(`f ${path} ${(await storage.readBytes(path)).length}`);
    }
  }

  return lines;
}

async function failureOf(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** The call is refused with io and nothing changes: memory, the stored string, the write count, a reload. */
async function expectRefusedWithoutTrace(
  store: Store,
  storage: MemoryStorage,
  call: () => Promise<unknown>,
): Promise<unknown> {
  const memory = await dump(storage);
  const raw = store.items.get(KEY);
  const writes = store.writes;
  const failure = await failureOf(call());

  expect(failure).toBeInstanceOf(StorageError);
  expect(failure).toMatchObject({ code: 'io' });
  expect(await dump(storage)).toEqual(memory);
  expect(store.items.get(KEY)).toBe(raw);
  expect(store.writes).toBe(writes);
  expect(await dump(open(store))).toEqual(memory);

  return failure;
}

/** The call succeeds, the store is written once and a reload sees exactly the memory. */
async function expectWritten(store: Store, storage: MemoryStorage, call: () => Promise<unknown>) {
  const writes = store.writes;

  await call();
  expect(store.writes).toBe(writes + 1);
  expect(await dump(open(store))).toEqual(await dump(storage));
}

describe('snapshot estimate: an exact number on known sets, the limit is inclusive', () => {
  it('control: the limit is 10 485 760 characters', () => {
    expect(LIMIT).toBe(10_485_760);
  });

  // Set A: '/d' 2+40, '/d/a.bin' (1 byte) 8+40+4, envelope 40 -> 134; big file P + 40 + 4c.
  // '/b' (P=2), c = 2 621 396: 134 + 42 + 10 485 584 = 10 485 760 = LIMIT. '/bb' is LIMIT + 1.
  const FILE_A_TRIPLES = 2_621_396;

  async function setUpFileA(store: Store) {
    const storage = open(store);

    await storage.mkdir('/d');
    await storage.writeBytes('/d/a.bin', new Uint8Array([1]));

    return storage;
  }

  it('A: estimate LIMIT + 1 (path one character longer than the one written at exactly LIMIT) is refused without trace', async () => {
    const store = new Store();
    const storage = await setUpFileA(store);

    await expectRefusedWithoutTrace(store, storage, () =>
      storage.writeBytes('/bb', new Uint8Array(3 * FILE_A_TRIPLES)),
    );
  });

  // Set B: one file '/xyz' (P=4): 40 + 44 + 4c; c = 2 621 419 -> LIMIT. Remainders 1 and 2 round up to c.
  const FILE_B_TRIPLES = 2_621_419;

  it('B: one node, bytes 3c-1 and 3c-2 (rounded up) are LIMIT and written', async () => {
    expect(40 + 4 + 40 + 4 * FILE_B_TRIPLES).toBe(LIMIT);

    for (const size of [3 * FILE_B_TRIPLES - 1, 3 * FILE_B_TRIPLES - 2]) {
      const store = new Store();
      const storage = open(store);

      await expectWritten(store, storage, () => storage.writeBytes('/xyz', new Uint8Array(size)));
    }
  });

  it('B2: LIMIT + 1 (path /wxy, 3c-2 bytes) and LIMIT + 4 (3c+1 bytes) are refused without trace', async () => {
    const store = new Store();
    const storage = open(store);

    await storage.writeText('/keep.txt', 'keep');
    // '/keep.txt' is 9 + 40 + 4 * ceil(4 / 3) = 57; then 40 + 57 + (P + 40) + 4c with c = 2 621 405.
    expect(40 + 57 + 4 + 40 + 4 * 2_621_405).toBe(LIMIT + 1);
    await expectRefusedWithoutTrace(store, storage, () =>
      storage.writeBytes('/wxy', new Uint8Array(3 * 2_621_405 - 2)),
    );
    expect(40 + 57 + 3 + 40 + 4 * 2_621_405).toBe(LIMIT);
    await expectWritten(store, storage, () =>
      storage.writeBytes('/wx', new Uint8Array(3 * 2_621_405 - 2)),
    );
    // now '/wx' holds 4c chars; overwrite with one byte past 3c: 4(c+1) -> LIMIT + 4
    await expectRefusedWithoutTrace(store, storage, () =>
      storage.writeBytes('/wx', new Uint8Array(3 * 2_621_405 + 1)),
    );
    expect((await open(store).readBytes('/wx')).length).toBe(3 * 2_621_405 - 2);
  });

  // Set C: '/p' 42, '/p/q' 44, file '/p/q/r' 46 + 4c, envelope 40 -> 172 + 4c; c = 2 621 397 -> LIMIT.
  const FILE_C_TRIPLES = 2_621_397;

  it('C: nested folders, exactly LIMIT written, LIMIT + 1 (/p/q/rr) refused', async () => {
    expect(40 + 42 + 44 + 46 + 4 * FILE_C_TRIPLES).toBe(LIMIT);
    const store = new Store();
    const storage = open(store);

    await storage.mkdir('/p/q');
    await expectRefusedWithoutTrace(store, storage, () =>
      storage.writeBytes('/p/q/rr', new Uint8Array(3 * FILE_C_TRIPLES)),
    );
    await expectWritten(store, storage, () =>
      storage.writeBytes('/p/q/r', new Uint8Array(3 * FILE_C_TRIPLES)),
    );
  });

  it('putFile over a cached file: the next snapshot carries the new content, not the cached base64', async () => {
    const store = new Store();
    const storage = open(store);

    await storage.writeText('/f.txt', 'old-old-old');
    await storage.putFile('/f.txt', 'brand new');
    await storage.mkdir('/touch');
    expect(await open(store).readText('/f.txt')).toBe('brand new');
  });

  it('putFile over a cached small file with a large one: the estimate follows the new content (LIMIT + 1 refused)', async () => {
    // '/f' 2+40, then mkdir '/m' 2+40, envelope 40 -> 124 + 4c; c = 2 621 409 -> LIMIT; 3c bytes and '/ff' -> LIMIT + 1
    const store = new Store();
    const storage = open(store);

    await storage.writeText('/ff', 'small');
    expect(40 + 3 + 40 + 2 + 40 + 4 * 2_621_409).toBe(LIMIT + 1);
    await storage.putFile('/ff', 'x'.repeat(3 * 2_621_409));
    const failure = await failureOf(storage.mkdir('/m'));

    expect(failure).toMatchObject({ code: 'io' });
    expect(await open(store).readText('/ff')).toBe('small');
  });
});

describe('the remembered refusal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function refusing() {
    const store = new Store();
    const storage = open(store);

    await storage.writeText('/a.txt', 'aaaa');
    await storage.writeText('/z.txt', 'z'.repeat(300));
    store.throwOnSet = true;
    const stringify = vi.spyOn(JSON, 'stringify');

    return { store, storage, stringify };
  }

  it('equal estimate with different content: not encoded, refused with the same message and cause, nothing changes', async () => {
    const { store, storage, stringify } = await refusing();
    const first = await expectRefusedWithoutTrace(store, storage, () =>
      storage.writeText('/b.txt', 'bb'),
    );

    expect(stringify).toHaveBeenCalledTimes(1);
    expect(store.thrown).toHaveLength(1);
    expect((first as StorageError).cause).toBe(store.thrown[0]);
    const second = await expectRefusedWithoutTrace(store, storage, () =>
      storage.writeText('/b.txt', 'cc'),
    );

    expect(stringify).toHaveBeenCalledTimes(1);
    expect(store.thrown).toHaveLength(1);
    expect((second as StorageError).message).toBe((first as StorageError).message);
    expect((second as StorageError).cause).toBe(store.thrown[0]);
  });

  it('an estimate one character below the remembered one is encoded and, with room, written', async () => {
    const { store, storage, stringify } = await refusing();

    await expectRefusedWithoutTrace(store, storage, () => storage.writeText('/bb.txt', 'x'));
    store.throwOnSet = false;
    await expectWritten(store, storage, () => storage.writeText('/b.txt', 'x'));
    expect(stringify).toHaveBeenCalledTimes(2);
  });

  it('a success forgets the refusal: growing back past the old refused size is encoded and written (no sticking)', async () => {
    const { store, storage, stringify } = await refusing();

    await expectRefusedWithoutTrace(store, storage, () => storage.writeText('/b.txt', 'bb'));
    store.throwOnSet = false;
    await expectWritten(store, storage, () => storage.remove('/z.txt'));
    expect(stringify).toHaveBeenCalledTimes(2);
    await expectWritten(store, storage, () => storage.writeText('/b.txt', 'b'.repeat(2000)));
    expect(stringify).toHaveBeenCalledTimes(3);
    await expectWritten(store, storage, () => storage.writeText('/z.txt', 'z'.repeat(300)));
    expect(stringify).toHaveBeenCalledTimes(4);
  });

  it('overwrite with a smaller file resets it too; a new instance on the same store starts without the refusal', async () => {
    const { store, storage } = await refusing();

    await expectRefusedWithoutTrace(store, storage, () => storage.writeText('/b.txt', 'bb'));
    store.throwOnSet = false;
    await expectWritten(store, storage, () => storage.writeText('/z.txt', 'z'));
    await expectWritten(store, storage, () => storage.writeText('/b.txt', 'b'.repeat(900)));

    const store2 = new Store();
    const old = open(store2);

    await old.writeText('/a.txt', 'a');
    store2.throwOnSet = true;
    await expectRefusedWithoutTrace(store2, old, () => old.writeText('/b.txt', 'bb'));
    store2.throwOnSet = false;
    const fresh = open(store2);

    await expectWritten(store2, fresh, () => fresh.writeText('/b.txt', 'bb'));
  });

  it('a sequence of mixed operations never reports a success the store lacks, nor stores a rejected change', async () => {
    const store = new Store();
    const storage = open(store);

    await storage.mkdir('/d');
    const steps: [boolean, () => Promise<unknown>][] = [
      [false, () => storage.writeText('/d/1.txt', '1'.repeat(50))],
      [true, () => storage.writeText('/d/2.txt', '2'.repeat(60))],
      [true, () => storage.writeText('/d/2.txt', '2'.repeat(61))],
      [true, () => storage.mkdir('/d/e')],
      [false, () => storage.remove('/d/1.txt')],
      [true, () => storage.writeText('/d/3.txt', '3')],
      [false, () => storage.writeText('/d/3.txt', '3'.repeat(500))],
      [true, () => storage.writeText('/d/4.txt', '4'.repeat(800))],
      [false, () => storage.mkdir('/d/f')],
      [false, () => storage.writeText('/d/4.txt', '4')],
      [true, () => storage.remove('/d/3.txt')],
      [false, () => storage.writeBytes('/d/5.bin', new Uint8Array(10))],
    ];
    const outcomes: string[] = [];

    for (const [throwing, step] of steps) {
      store.throwOnSet = throwing;
      const memory = await dump(storage);
      const raw = store.items.get(KEY);
      const failure = await failureOf(step());

      if (failure === undefined) {
        expect(await dump(open(store))).toEqual(await dump(storage));
      } else {
        expect(failure).toBeInstanceOf(StorageError);
        expect(await dump(storage)).toEqual(memory);
        expect(store.items.get(KEY)).toBe(raw);
      }

      outcomes.push(failure === undefined ? 'ok' : (failure as StorageError).code);
    }

    // Counted by hand from the ticket's rule (refused while the estimate is at or above the remembered one; a
    // success forgets it) and the lead's decision (a store with room again stays refused until the state shrinks):
    // step 7 is that decision; step 11 removes a file whose write was refused (step 6), so it is not_found.
    // The list doubles as the control: both branches occur.
    expect(outcomes).toEqual([
      'ok',
      'io',
      'io',
      'io',
      'ok',
      'io',
      'io',
      'io',
      'ok',
      'ok',
      'not_found',
      'ok',
    ]);
  });
});
