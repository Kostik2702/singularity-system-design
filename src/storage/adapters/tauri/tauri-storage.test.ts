import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { codeOf } from '@/storage/testing/results';
import { describeStorageContract } from '@/storage/adapters/contract';
import { SLICED_ABOVE_CHARS } from '@/storage/adapters/encode-sliced';
import { fake, fsModule, ipc } from './fake-plugin-fs';
import { createTauriStorage } from './tauri-storage';

vi.mock('@tauri-apps/plugin-fs', async () => (await import('./fake-plugin-fs')).fsModule);

describeStorageContract('tauri', () => {
  fake.reset();

  return { adapter: createTauriStorage(), root: '/work' };
});

async function errorOf(promise: Promise<unknown>): Promise<StorageError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof StorageError) {
      return error;
    }

    throw error;
  }

  throw new Error('expected a rejection');
}

describe('tauri storage: plugin calls', () => {
  const storage = createTauriStorage();

  beforeEach(() => fake.reset());

  it('readText checks the path, then reads it as text', async () => {
    await storage.writeText('/work/a.txt', 'hi');
    fsModule.exists.mockClear();
    fsModule.stat.mockClear();
    expect(await storage.readText('/work/a.txt')).toBe('hi');
    expect(fsModule.exists).toHaveBeenCalledWith('/work/a.txt');
    expect(fsModule.stat).toHaveBeenCalledWith('/work/a.txt');
    expect(fsModule.readTextFile).toHaveBeenCalledExactlyOnceWith('/work/a.txt');
  });

  it('readBytes checks the path, then reads the raw bytes with readFile (never readTextFile)', async () => {
    await storage.writeBytes('/work/a.bin', new Uint8Array([0xef, 0xbb, 0xbf, 0xff, 0x00]));
    fsModule.exists.mockClear();
    ipc.invoke.mockClear();
    expect([...(await storage.readBytes('/work/a.bin'))]).toEqual([0xef, 0xbb, 0xbf, 0xff, 0x00]);
    expect(fsModule.exists).toHaveBeenCalledWith('/work/a.bin');
    expect(fsModule.readFile).toHaveBeenCalledExactlyOnceWith('/work/a.bin');
    expect(fsModule.readTextFile).not.toHaveBeenCalled();
    expect(ipc.invoke).not.toHaveBeenCalled();
  });

  it('writeText sends the UTF-8 bytes and the encoded path to write_file_atomic, nothing else writes', async () => {
    await storage.writeText('/work/ü.txt', 'hi ü');
    expect(ipc.invoke).toHaveBeenCalledTimes(1);
    const [command, body, options] = ipc.invoke.mock.calls[0] ?? [];

    expect(command).toBe('write_file_atomic');
    expect(new TextDecoder().decode(body as Uint8Array)).toBe('hi ü');
    expect(options).toEqual({ headers: { path: encodeURIComponent('/work/ü.txt') } });
    expect(fsModule.writeTextFile).not.toHaveBeenCalled();
    expect(fsModule.writeFile).not.toHaveBeenCalled();
    expect(fsModule.rename).not.toHaveBeenCalled();
    expect(fsModule.mkdir).not.toHaveBeenCalled();
  });

  it('a path with spaces and non-ASCII letters reaches the command intact', async () => {
    await storage.mkdir('/work/мой проект');
    await storage.writeText('/work/мой проект/a#b?.json', 'x');
    expect(await storage.readText('/work/мой проект/a#b?.json')).toBe('x');
    expect(ipc.invoke.mock.calls[0]?.[2]).toEqual({
      headers: { path: encodeURIComponent('/work/мой проект/a#b?.json') },
    });
  });

  it('writeBytes sends the bytes themselves through the same command', async () => {
    await storage.writeBytes('/work/b.bin', new Uint8Array([1, 2, 3]));
    expect(ipc.invoke).toHaveBeenCalledTimes(1);
    const [command, body, options] = ipc.invoke.mock.calls[0] ?? [];

    expect(command).toBe('write_file_atomic');
    expect(Array.from(body as Uint8Array)).toEqual([1, 2, 3]);
    expect(options).toEqual({ headers: { path: encodeURIComponent('/work/b.bin') } });
    expect(fsModule.writeFile).not.toHaveBeenCalled();
    expect(fsModule.writeTextFile).not.toHaveBeenCalled();
  });

  it('writeBytes keeps the bytes it was given even if the caller reuses the buffer at once', async () => {
    const buffer = new Uint8Array([7, 8, 9]);
    const pending = storage.writeBytes('/work/c.bin', buffer);

    buffer.fill(0);
    await pending;
    expect(Array.from(ipc.invoke.mock.calls[0]?.[1] as Uint8Array)).toEqual([7, 8, 9]);
  });

  it('a write to a missing folder or below a file is refused before the command is called', async () => {
    expect(await codeOf(storage.writeText('/work/missing/a.txt', 'x'))).toBe('not_found');
    await storage.writeText('/work/file', 'x');
    ipc.invoke.mockClear();
    expect(await codeOf(storage.writeText('/work/file/a.txt', 'x'))).toBe('not_a_directory');
    await storage.mkdir('/work/dir');
    expect(await codeOf(storage.writeBytes('/work/dir', new Uint8Array([1])))).toBe('io');
    expect(ipc.invoke).not.toHaveBeenCalled();
  });

  it('exists calls the plugin exists only', async () => {
    await storage.exists('/work/none');
    expect(fsModule.exists).toHaveBeenCalledExactlyOnceWith('/work/none');
    expect(fsModule.stat).not.toHaveBeenCalled();
  });

  it('list calls readDir on the directory', async () => {
    await storage.list('/work');
    expect(fsModule.readDir).toHaveBeenCalledExactlyOnceWith('/work');
  });

  it('mkdir creates recursively; on an existing directory it calls no mkdir', async () => {
    await storage.mkdir('/work/a/b');
    expect(fsModule.mkdir).toHaveBeenCalledExactlyOnceWith('/work/a/b', { recursive: true });
    fsModule.mkdir.mockClear();
    await storage.mkdir('/work/a/b');
    expect(fsModule.mkdir).not.toHaveBeenCalled();
  });

  it('remove goes through the remove_entry command with the path, a folder and a file alike, never the plugin', async () => {
    await storage.mkdir('/work/d');
    await storage.writeText('/work/d/inner.txt', 'x');
    await storage.writeText('/work/f', 'x');
    ipc.invoke.mockClear();
    await storage.remove('/work/d');
    expect(ipc.invoke).toHaveBeenLastCalledWith('remove_entry', { path: '/work/d' }, undefined);
    expect(fake.names('/work')).toEqual(['f']);
    await storage.remove('/work/f');
    expect(ipc.invoke).toHaveBeenLastCalledWith('remove_entry', { path: '/work/f' }, undefined);
    expect(ipc.invoke).toHaveBeenCalledTimes(2);
    expect(fake.names('/work')).toEqual([]);
    expect(fsModule.remove).not.toHaveBeenCalled();
  });

  it('remove of a missing path is not_found and calls no command', async () => {
    expect(await codeOf(storage.remove('/work/none'))).toBe('not_found');
    expect(ipc.invoke).not.toHaveBeenCalled();
    expect(fsModule.remove).not.toHaveBeenCalled();
  });

  it('removeEmptyDir goes through remove_entry with emptyOnly, never the plugin', async () => {
    await storage.mkdir('/work/d');
    ipc.invoke.mockClear();
    await storage.removeEmptyDir('/work/d');
    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith(
      'remove_entry',
      { path: '/work/d', emptyOnly: true },
      undefined,
    );
    expect(fake.names('/work')).toEqual([]);
    expect(fsModule.remove).not.toHaveBeenCalled();
  });

  it('removeEmptyDir of a missing path is not_found and of a file not_a_directory, with no command', async () => {
    await storage.writeText('/work/f', 'x');
    ipc.invoke.mockClear();
    expect(await codeOf(storage.removeEmptyDir('/work/none'))).toBe('not_found');
    expect(await codeOf(storage.removeEmptyDir('/work/f'))).toBe('not_a_directory');
    expect(ipc.invoke).not.toHaveBeenCalled();
    expect(fake.names('/work')).toEqual(['f']);
  });

  it('removeEmptyDir of a folder that got a file after the check is not_empty, as the command says', async () => {
    await storage.mkdir('/work/d');

    ipc.invoke.mockImplementationOnce(async () => {
      await storage.writeText('/work/d/late.txt', 'late');

      throw { code: 'not_empty', message: 'directory is not empty' };
    });

    const error = await errorOf(storage.removeEmptyDir('/work/d'));

    expect(error.code).toBe('not_empty');
    expect(error.path).toBe('/work/d');
    expect(fake.names('/work/d')).toEqual(['late.txt']);
  });

  it('removeEmptyDir tells not_empty by the code of the command error, not by its words', async () => {
    await storage.mkdir('/work/d');

    for (const rejection of [
      'directory is not empty',
      { message: 'directory is not empty' },
      { code: 'other', message: 'directory is not empty' },
      { code: 'not_empty_at_all' },
      null,
    ]) {
      ipc.invoke.mockRejectedValueOnce(rejection);
      const error = await errorOf(storage.removeEmptyDir('/work/d'));

      expect(error.code, JSON.stringify(rejection)).toBe('io');
      expect(error.cause).toBe(rejection);
    }

    expect(fake.names('/work')).toEqual(['d']);
  });

  it('removeEmptyDir refused by the command for another reason (a root, the scope) is io, not not_empty', async () => {
    await storage.mkdir('/work/root');
    const message =
      'protected path: /work/root is a root of the fs scope or holds one, it cannot be removed';

    ipc.invoke.mockRejectedValueOnce(message);
    const error = await errorOf(storage.removeEmptyDir('/work/root'));

    expect(error.code).toBe('io');
    expect(error.cause).toBe(message);
    expect(fake.names('/work')).toEqual(['root']);
  });

  it('join is synchronous and equals joinPath', () => {
    expect(storage.join('/work', 'a/', '/b')).toBe('/work/a/b');
  });
});

describe('tauri storage: plugin errors become StorageError', () => {
  const storage = createTauriStorage();

  beforeEach(() => fake.reset());

  it('exists never throws, even when the plugin rejects', async () => {
    fake.failOn('exists');
    expect(await storage.exists('/work')).toBe(false);
  });

  it('a failing readTextFile is io with the plugin error as cause and the path', async () => {
    await storage.writeText('/work/a.txt', 'x');
    const cause = fake.failOn('readTextFile');
    const error = await errorOf(storage.readText('/work/a.txt'));

    expect(error.code).toBe('io');
    expect(error.cause).toBe(cause);
    expect(error.path).toBe('/work/a.txt');
  });

  it('a failing readFile in readBytes is io with the error as cause and the path', async () => {
    await storage.writeText('/work/a.txt', 'x');
    const cause = fake.failOn('readFile');
    const error = await errorOf(storage.readBytes('/work/a.txt'));

    expect(error.code).toBe('io');
    expect(error.cause).toBe(cause);
    expect(error.path).toBe('/work/a.txt');
  });

  it('a failing exists/stat during a check is io, not a guess from the message', async () => {
    await storage.writeText('/work/a.txt', 'x');
    fake.failOn('stat');
    expect(await codeOf(storage.readText('/work/a.txt'))).toBe('io');
  });

  it('a failing readDir, mkdir and remove are io', async () => {
    await storage.mkdir('/work/d');
    fake.failOn('readDir');
    fake.failOn('mkdir');
    fake.failOn('remove_entry');
    expect(await codeOf(storage.list('/work/d'))).toBe('io');
    expect(await codeOf(storage.mkdir('/work/new'))).toBe('io');
    expect(await codeOf(storage.remove('/work/d'))).toBe('io');
  });
});

// The window has no `fs:allow-remove`; removal is the app's command `remove_entry`, which refuses the roots of the
// scope. Rust tests prove the refusals; here is what the adapter makes of them.
describe('tauri storage: remove through remove_entry', () => {
  const storage = createTauriStorage();

  beforeEach(() => fake.reset());

  it('a path the command refuses to remove (a root of the scope, what holds one) is io with the message as cause', async () => {
    await storage.mkdir('/work/root');
    await storage.writeText('/work/root/keep.txt', 'x');
    const message =
      'protected path: /work/root is a root of the fs scope or holds one, it cannot be removed';

    ipc.invoke.mockRejectedValueOnce(message);
    const error = await errorOf(storage.remove('/work/root'));

    expect(error.code).toBe('io');
    expect(error.cause).toBe(message);
    expect(error.path).toBe('/work/root');
    expect(fake.names('/work/root')).toEqual(['keep.txt']);
  });

  it('a path outside the scope is io too: the command, not the plugin, says so', async () => {
    await storage.writeText('/work/a.txt', 'x');
    const message = 'forbidden path: /work/a.txt, it is not allowed by the fs scope';

    ipc.invoke.mockRejectedValueOnce(message);
    const error = await errorOf(storage.remove('/work/a.txt'));

    expect(error.code).toBe('io');
    expect(error.cause).toBe(message);
    expect(fake.names('/work')).toEqual(['a.txt']);
  });

  it('a command that fails because the path vanished meanwhile is io, not not_found', async () => {
    await storage.writeText('/work/a.txt', 'x');
    ipc.invoke.mockRejectedValueOnce(
      'failed to remove /work/a.txt: No such file or directory (os error 2)',
    );
    expect(await codeOf(storage.remove('/work/a.txt'))).toBe('io');
  });
});

// The plugin rejects exists/stat outside $DOCUMENT and $CONFIG, the home folder included. Without ~/Documents or
// ~/.config the climb to an existing ancestor reaches $HOME, and that rejection must not fail.
describe('tauri storage: first run without ~/Documents and ~/.config', () => {
  const storage = createTauriStorage();
  const GRANTED = ['/home/u/Documents', '/home/u/.config'];
  const outsideGrant = (path: string): boolean =>
    !GRANTED.some((root) => path === root || path.startsWith(`${root}/`));

  beforeEach(() => {
    fake.reset();
    fake.failOn('exists', outsideGrant);
    fake.failOn('stat', outsideGrant);
  });

  it('mkdir creates the projects folder and the folders above it', async () => {
    await storage.mkdir('/home/u/Documents/singularity-system-design');
    expect(await storage.exists('/home/u/Documents/singularity-system-design')).toBe(true);
  });

  it('mkdir creates the config folder and the folders above it', async () => {
    await storage.mkdir('/home/u/.config/com.example.app');
    expect(await storage.exists('/home/u/.config/com.example.app')).toBe(true);
  });

  it('the climb stops at the first folder the window may not probe', async () => {
    await storage.mkdir('/home/u/Documents/singularity-system-design');
    const probed = [...fsModule.exists.mock.calls, ...fsModule.stat.mock.calls].map(
      ([path]) => path,
    );

    expect(probed.filter(outsideGrant)).toEqual(['/home/u']);
  });

  it('a file in the granted part of the way is still found: not_a_directory', async () => {
    await storage.mkdir('/home/u/.config');
    await storage.writeText('/home/u/.config/blocker', 'x');
    expect(await codeOf(storage.mkdir('/home/u/.config/blocker/app'))).toBe('not_a_directory');
  });

  it('a write into a missing folder is not_found, not io', async () => {
    expect(await codeOf(storage.writeText('/home/u/Documents/none/a.txt', 'x'))).toBe('not_found');
  });

  it('a failure of the folder creation itself stays io', async () => {
    fake.failOn('mkdir');
    expect(await codeOf(storage.mkdir('/home/u/Documents/singularity-system-design'))).toBe('io');
  });
});

describe('tauri storage: atomic write', () => {
  const storage = createTauriStorage();

  beforeEach(() => fake.reset());

  it('a failing command: io with its error as cause, the old content still readable, nothing left', async () => {
    await storage.writeText('/work/a.txt', 'old');
    const cause = fake.failOn('write_file_atomic');
    const error = await errorOf(storage.writeText('/work/a.txt', 'new'));

    expect(error.code).toBe('io');
    expect(error.cause).toBe(cause);
    expect(error.path).toBe('/work/a.txt');
    expect(fake.names('/work')).toEqual(['a.txt']);
    expect(await storage.readText('/work/a.txt')).toBe('old');
  });

  it('a failing command for bytes: io, the old bytes intact', async () => {
    await storage.writeBytes('/work/b.bin', new Uint8Array([0x6f]));
    fake.failOn('write_file_atomic');
    expect(await codeOf(storage.writeBytes('/work/b.bin', new Uint8Array([0x6e])))).toBe('io');
    expect(fake.names('/work')).toEqual(['b.bin']);
    expect(await storage.readText('/work/b.bin')).toBe('o');
  });

  it('a failed write of a new file leaves no file', async () => {
    fake.failOn('write_file_atomic');
    expect(await codeOf(storage.writeText('/work/new.txt', 'x'))).toBe('io');
    expect(fake.names('/work')).toEqual([]);
  });

  it('a path the scope refuses is io (the command rejects with a message, not a code)', async () => {
    ipc.invoke.mockRejectedValueOnce('forbidden path: /etc/x, it is not allowed by the fs scope');
    const error = await errorOf(storage.writeText('/work/a.txt', 'x'));

    expect(error.code).toBe('io');
    expect(error.cause).toBe('forbidden path: /etc/x, it is not allowed by the fs scope');
    expect(fake.names('/work')).toEqual([]);
  });

  it("writes no temporary file itself and does not clean up: that is the command's job", async () => {
    await storage.writeText('/work/a.txt', 'x');
    fake.failOn('write_file_atomic');
    await codeOf(storage.writeText('/work/a.txt', 'y'));
    expect(fsModule.remove).not.toHaveBeenCalled();
    expect(fsModule.rename).not.toHaveBeenCalled();
  });

  it('a successful write replaces the whole content', async () => {
    await storage.writeText('/work/a.txt', 'a longer old content');
    await storage.writeText('/work/a.txt', 'new');
    expect(await storage.readText('/work/a.txt')).toBe('new');
    expect(fake.names('/work')).toEqual(['a.txt']);
  });
});

describe('tauri storage: a long text', () => {
  const storage = createTauriStorage();
  // 12 Mi characters of 2 and 3 bytes: the encoding of it is longer than one slice (ASCII alone is too quick)
  const long = 'я€'.repeat(6 << 20);

  beforeEach(() => fake.reset());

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
    expect(await threadGivenBack(() => storage.writeText('/work/long.txt', long))).toBe(true);
    const short = 'x'.repeat(SLICED_ABOVE_CHARS);

    expect(await threadGivenBack(() => storage.writeText('/work/short.txt', short))).toBe(false);
    expect(await storage.readText('/work/long.txt')).toBe(long);
    expect(await storage.readText('/work/short.txt')).toBe(short);
  });

  it('the bytes handed to the command are those of TextEncoder', async () => {
    const text = `${'я'.repeat(SLICED_ABOVE_CHARS)}😀€a`;

    await storage.writeText('/work/f.txt', text);
    const sent = ipc.invoke.mock.calls.find(([command]) => command === 'write_file_atomic')?.[1];
    const expected = new TextEncoder().encode(text);

    expect(ArrayBuffer.isView(sent)).toBe(true);
    const bytes = sent as Uint8Array;

    expect(bytes.length).toBe(expected.length);
    expect(bytes.every((byte, i) => byte === expected[i])).toBe(true);
  });

  it('two writes of one path, the long one first: the second stays on the disk', async () => {
    await Promise.all([
      storage.writeText('/work/f.txt', long),
      storage.writeText('/work/f.txt', 'second'),
    ]);
    expect(await storage.readText('/work/f.txt')).toBe('second');
  });

  it('the short one first, the long one second: the long one stays', async () => {
    await Promise.all([
      storage.writeText('/work/f.txt', 'first'),
      storage.writeText('/work/f.txt', long),
    ]);
    expect(await storage.readText('/work/f.txt')).toBe(long);
  });

  it('the commands go one after another: the second starts after the first has ended', async () => {
    const spans: string[] = [];

    ipc.invoke.mockImplementationOnce(async () => {
      spans.push('first:start');
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      spans.push('first:end');
    });

    ipc.invoke.mockImplementationOnce(async () => {
      spans.push('second:start');
    });

    await Promise.all([
      storage.writeText('/work/f.txt', long),
      storage.writeText('/work/f.txt', 'second'),
    ]);
    expect(spans).toEqual(['first:start', 'first:end', 'second:start']);
  });

  it('a failed command after a long text: the file stays as it was, the caller sees io, the next write is not held', async () => {
    await storage.writeText('/work/f.txt', 'old');
    const cause = fake.failOn('write_file_atomic', (path) => path === '/work/f.txt');
    const failed = errorOf(storage.writeText('/work/f.txt', long));
    const next = errorOf(storage.writeText('/work/f.txt', 'next'));

    expect(await failed).toMatchObject({ code: 'io', cause });
    expect(await next).toMatchObject({ code: 'io', cause });
    expect(await storage.readText('/work/f.txt')).toBe('old');
    expect(fake.names('/work')).toEqual(['f.txt']);
  });
});

describe('tauri storage: the changes of one path go in the order of the calls', () => {
  const storage = createTauriStorage();
  // 1 Mi characters and a little more: longer than the threshold of the sliced encoding, so the write is pending
  const long = 'я€'.repeat((1 << 19) + 1000);
  const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

  beforeEach(() => fake.reset());

  it('a long writeText, then writeBytes of the same path: the bytes stay', async () => {
    await Promise.all([
      storage.writeText('/work/c.json', long),
      storage.writeBytes('/work/c.json', bytesOf('bytes')),
    ]);
    expect(await storage.readText('/work/c.json')).toBe('bytes');
  });

  it('a long writeText, then remove: the file is gone', async () => {
    await storage.writeText('/work/c.json', 'old');
    await Promise.all([storage.writeText('/work/c.json', long), storage.remove('/work/c.json')]);
    expect(await storage.exists('/work/c.json')).toBe(false);
  });

  it('write, remove, write again, all without await: the last one stays', async () => {
    await Promise.all([
      storage.writeText('/work/c.json', long),
      storage.remove('/work/c.json'),
      storage.writeBytes('/work/c.json', bytesOf('last')),
    ]);
    expect(await storage.readText('/work/c.json')).toBe('last');
  });

  it('a long writeText, then mkdir of the same path: refused, the file was there first', async () => {
    const [, made] = await Promise.all([
      storage.writeText('/work/c.json', long),
      codeOf(storage.mkdir('/work/c.json')),
    ]);

    expect(made).toBe('already_exists');
    expect(await storage.readText('/work/c.json')).toBe(long);
  });

  it('removeEmptyDir waits for the changes called before it', async () => {
    const [, removed] = await Promise.all([
      storage.writeText('/work/c.json', long),
      codeOf(storage.removeEmptyDir('/work/c.json')),
    ]);

    expect(removed).toBe('not_a_directory');
    expect(await storage.readText('/work/c.json')).toBe(long);
  });

  it('a double slash is the same path: the second call waits for the first', async () => {
    await Promise.all([
      storage.writeText('/work//c.json', long),
      storage.writeBytes('/work/c.json', bytesOf('bytes')),
    ]);
    expect(await storage.readText('/work/c.json')).toBe('bytes');
    await Promise.all([
      storage.writeText('/work/c.json', long),
      storage.writeBytes('/work//c.json', bytesOf('again')),
    ]);
    expect(await storage.readText('/work/c.json')).toBe('again');
  });

  it('a trailing slash is the same path: the remove waits for the long write', async () => {
    await Promise.all([storage.writeText('/work/c.json', long), storage.remove('/work/c.json/')]);
    expect(await storage.exists('/work/c.json')).toBe(false);
  });

  it('mkdir and removeEmptyDir with a double or trailing slash work on the normalised key, as for /work/p', async () => {
    await storage.mkdir('/work//p');
    await storage.mkdir('/work/p/');
    expect(fake.names('/work')).toEqual(['p']);
    await storage.removeEmptyDir('/work/p/');
    expect(fake.names('/work')).toEqual([]);
    await storage.mkdir('/work/p');
    await storage.removeEmptyDir('/work//p');
    expect(fake.names('/work')).toEqual([]);
  });

  it('mkdir and removeEmptyDir queue behind a long write of the same path spelled with extra slashes', async () => {
    const [, made] = await Promise.all([
      storage.writeText('/work/c.json', long),
      codeOf(storage.mkdir('/work//c.json/')),
    ]);

    expect(made).toBe('already_exists');
    const [, removed] = await Promise.all([
      storage.writeText('/work/d.json', long),
      codeOf(storage.removeEmptyDir('/work//d.json/')),
    ]);

    expect(removed).toBe('not_a_directory');
  });

  it('paths that only look alike are not held back by each other', async () => {
    const order: string[] = [];
    const slow = storage.writeText('/work/a.json', long).then(() => order.push('a'));
    const quick = storage.writeBytes('/work/ab.json', bytesOf('q')).then(() => order.push('ab'));

    await Promise.all([slow, quick]);
    expect(order).toEqual(['ab', 'a']);
  });

  it('the bytes are copied at the call: a buffer the caller reuses after it does not change the write', async () => {
    const behind = bytesOf('abc');
    const pending = storage.writeText('/work/d.bin', long);
    const write = storage.writeBytes('/work/d.bin', behind);

    behind.fill(0);
    await Promise.all([pending, write]);
    expect(await storage.readText('/work/d.bin')).toBe('abc');
  });

  it('a read of the path waits for the long write called before it', async () => {
    const write = storage.writeText('/work/c.json', long);

    expect(await storage.readText('/work/c.json')).toBe(long);
    await write;
    const second = storage.writeText('/work/c.json', `${long}x`);

    expect(await storage.exists('/work/c.json')).toBe(true);
    expect((await storage.readBytes('/work/c.json')).length).toBe(bytesOf(`${long}x`).length);
    await second;
  });

  it('a failed long write does not hold the changes after it: remove and write go through', async () => {
    await storage.writeText('/work/c.json', 'old');
    const cause = fake.failOn('write_file_atomic', (path) => path === '/work/c.json');
    const failed = errorOf(storage.writeText('/work/c.json', long));
    const removed = storage.remove('/work/c.json');

    expect(await failed).toMatchObject({ code: 'io', cause });
    await removed;
    expect(await storage.exists('/work/c.json')).toBe(false);
  });

  it('a failed change of any kind does not hold the next one', async () => {
    const missing = codeOf(storage.remove('/work/none'));
    const made = storage.writeText('/work/none', 'x');

    expect(await missing).toBe('not_found');
    await made;
    expect(await storage.readText('/work/none')).toBe('x');
  });
});

describe('tauri storage: fileId', () => {
  const storage = createTauriStorage();
  const info = (dev: number | null, ino: number | null) => ({
    isFile: true,
    isDirectory: false,
    isSymlink: false,
    mtime: new Date(0),
    size: 0,
    dev,
    ino,
  });

  beforeEach(() => fake.reset());

  it('is the device and the inode of the stat of the path', async () => {
    fsModule.stat.mockResolvedValueOnce(info(16777232, 28373212));
    expect(await storage.fileId?.('/work/a.json')).toBe('16777232:28373212');
    expect(fsModule.stat).toHaveBeenCalledExactlyOnceWith('/work/a.json');
  });

  it('is the same for two spellings the plugin reports as one file, and differs for two files', async () => {
    fsModule.stat
      .mockResolvedValueOnce(info(1, 7))
      .mockResolvedValueOnce(info(1, 7))
      .mockResolvedValueOnce(info(1, 8))
      .mockResolvedValueOnce(info(2, 7));
    const ids = [
      await storage.fileId?.('/work/ᾷ.json'),
      await storage.fileId?.('/work/ᾼ͂.json'),
      await storage.fileId?.('/work/other.json'),
      await storage.fileId?.('/work/other-device.json'),
    ];

    expect(ids[0]).toBe(ids[1]);
    expect(new Set(ids).size).toBe(3);
  });

  it('is null where the plugin has no inode or no device (Windows)', async () => {
    fsModule.stat.mockResolvedValueOnce(info(null, null));
    expect(await storage.fileId?.('/work/a.json')).toBeNull();
    fsModule.stat.mockResolvedValueOnce(info(1, null));
    expect(await storage.fileId?.('/work/a.json')).toBeNull();
    fsModule.stat.mockResolvedValueOnce(info(null, 5));
    expect(await storage.fileId?.('/work/a.json')).toBeNull();
  });

  it('is null when the plugin has no such fields at all', async () => {
    await storage.writeText('/work/a.json', 'x');
    expect(await storage.fileId?.('/work/a.json')).toBeNull();
  });

  it('is null, not an error, when stat fails or the path is missing', async () => {
    expect(await storage.fileId?.('/work/none.json')).toBeNull();
    await storage.writeText('/work/a.json', 'x');
    fake.failOn('stat');
    expect(await storage.fileId?.('/work/a.json')).toBeNull();
  });

  it('waits for a write of the same path called before it, and only then asks stat', async () => {
    const original = ipc.invoke.getMockImplementation();

    expect(original).toBeDefined();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    ipc.invoke.mockImplementationOnce(async (...args: Parameters<NonNullable<typeof original>>) => {
      await gate;

      return original!(...args);
    });

    const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    const write = storage.writeText('/work/a.json', 'x');

    await flush();
    expect(ipc.invoke).toHaveBeenCalledTimes(1); // The write is held at the gate
    fsModule.stat.mockClear();
    const id = storage.fileId?.('/work/a.json');

    await flush();
    expect(fsModule.stat).not.toHaveBeenCalled();
    release();
    await write;
    await id; // The fake fills no dev/ino: the value is null, the order is what counts
    expect(fsModule.stat).toHaveBeenCalledWith('/work/a.json');
  });
});

describe('tauri storage: fileMark', () => {
  const storage = createTauriStorage();
  const file = {
    isFile: true,
    isDirectory: false,
    isSymlink: false,
    mtime: new Date(1_700_000_000_000),
    size: 10,
    dev: 1,
    ino: 7,
  };
  const markFor = async (info: typeof file) => {
    fsModule.stat.mockResolvedValueOnce(info);

    return storage.fileMark?.('/work/a.json');
  };

  beforeEach(() => fake.reset());

  it('is the same for the same answer of stat', async () => {
    const mark = await markFor(file);

    expect(mark).toEqual(expect.any(String));
    expect(await markFor({ ...file })).toBe(mark);
    expect(fsModule.stat).toHaveBeenCalledWith('/work/a.json');
  });

  it.each([
    ['the time by 1 ms', { mtime: new Date(1_700_000_000_001) }],
    ['the size', { size: 11 }],
    ['the inode', { ino: 8 }],
    ['the device', { dev: 2 }],
  ])('differs when only %s differs', async (_name, change) => {
    const mark = await markFor(file);

    expect(await markFor({ ...file, ...change })).not.toBe(mark);
  });

  it('is made of the time and the size where the plugin has no inode (Windows)', async () => {
    const windows = { ...file, dev: null, ino: null };

    fsModule.stat.mockResolvedValueOnce(windows);
    const mark = await storage.fileMark?.('/work/a.json');

    fsModule.stat
      .mockResolvedValueOnce({ ...windows, mtime: new Date(1_700_000_000_001) })
      .mockResolvedValueOnce({ ...windows, size: 11 });

    expect(mark).toEqual(expect.any(String));
    expect(await storage.fileMark?.('/work/a.json')).not.toBe(mark);
    expect(await storage.fileMark?.('/work/a.json')).not.toBe(mark);
  });

  it.each([
    ['no time', null],
    ['a time that is no date', new Date(Number.NaN)],
  ])('is null when stat gives %s', async (_name, mtime) => {
    fsModule.stat.mockResolvedValueOnce({ ...file, mtime });

    expect(await storage.fileMark?.('/work/a.json')).toBeNull();
  });

  it('is null, not an error, when stat fails', async () => {
    await storage.writeText('/work/a.json', 'x');
    fake.failOn('stat');

    expect(await storage.fileMark?.('/work/a.json')).toBeNull();
  });
});
