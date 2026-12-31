import { describe, expect, it } from 'vitest';
import { codeOf } from '@/storage/testing/results';
import { SLICED_ABOVE_CHARS } from '@/storage/adapters/encode-sliced';
import { MemoryStorage } from './memory-storage';

describe('MemoryStorage: a long text', () => {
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

describe('MemoryStorage: the changes of one path go in the order of the calls', () => {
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

  it('fileMark waits for the long write called before it', async () => {
    const storage = await newStorage();

    await storage.writeText('/w/c.json', 'old');
    const before = await storage.fileMark('/w/c.json');
    const write = storage.writeText('/w/c.json', long);

    const after = await storage.fileMark('/w/c.json');

    expect(after).toEqual(expect.any(String));
    expect(after).not.toBe(before);
    await write;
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
