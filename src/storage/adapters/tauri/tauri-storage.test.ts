import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '../../errors';
import type { StorageErrorCode } from '../../errors';
import { describeStorageContract } from '../contract';
import { fake, fsModule } from './fake-plugin-fs';
import { createTauriStorage, pickDirectory, tempFileName } from './index';

vi.mock('@tauri-apps/plugin-fs', async () => (await import('./fake-plugin-fs')).fsModule);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

describeStorageContract('tauri', () => {
  fake.reset();
  return { adapter: createTauriStorage(), root: '/work' };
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

async function errorOf(promise: Promise<unknown>): Promise<StorageError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof StorageError) return error;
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

  it('writeText writes a temporary sibling, renames it over the target, writes nothing else', async () => {
    await storage.writeText('/work/a.txt', 'hi');
    expect(fsModule.writeTextFile).toHaveBeenCalledTimes(1);
    const [tempPath, data] = fsModule.writeTextFile.mock.calls[0] ?? [];
    expect(data).toBe('hi');
    expect(tempPath).not.toBe('/work/a.txt');
    expect(tempPath).toMatch(/^\/work\/\.a\.txt\..+\.tmp$/);
    expect(fsModule.rename).toHaveBeenCalledExactlyOnceWith(tempPath, '/work/a.txt');
    expect(fsModule.writeFile).not.toHaveBeenCalled();
    expect(fsModule.mkdir).not.toHaveBeenCalled();
  });

  it('writeBytes goes through writeFile with the bytes, then rename', async () => {
    await storage.writeBytes('/work/b.bin', new Uint8Array([1, 2, 3]));
    expect(fsModule.writeFile).toHaveBeenCalledTimes(1);
    const [tempPath, data] = fsModule.writeFile.mock.calls[0] ?? [];
    expect(data).toEqual(new Uint8Array([1, 2, 3]));
    expect(fsModule.rename).toHaveBeenCalledExactlyOnceWith(tempPath, '/work/b.bin');
    expect(fsModule.writeTextFile).not.toHaveBeenCalled();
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

  it('remove is recursive for a directory and not for a file', async () => {
    await storage.mkdir('/work/d');
    await storage.writeText('/work/f', 'x');
    fsModule.remove.mockClear();
    await storage.remove('/work/d');
    expect(fsModule.remove).toHaveBeenLastCalledWith('/work/d', { recursive: true });
    await storage.remove('/work/f');
    expect(fsModule.remove).toHaveBeenLastCalledWith('/work/f', { recursive: false });
  });

  it('join is synchronous and equals joinPath', () => {
    expect(storage.join('/work', 'a/', '/b')).toBe('/work/a/b');
  });

  it('tempFileName is a hidden sibling name built from the target name and a nonce', () => {
    expect(tempFileName('a.txt', 'x1')).toBe('.a.txt.x1.tmp');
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

  it('a failing exists/stat during a check is io, not a guess from the message', async () => {
    await storage.writeText('/work/a.txt', 'x');
    fake.failOn('stat');
    expect(await codeOf(storage.readText('/work/a.txt'))).toBe('io');
  });

  it('a failing readDir, mkdir and remove are io', async () => {
    await storage.mkdir('/work/d');
    fake.failOn('readDir');
    fake.failOn('mkdir');
    fake.failOn('remove');
    expect(await codeOf(storage.list('/work/d'))).toBe('io');
    expect(await codeOf(storage.mkdir('/work/new'))).toBe('io');
    expect(await codeOf(storage.remove('/work/d'))).toBe('io');
  });
});

describe('tauri storage: atomic write', () => {
  const storage = createTauriStorage();

  beforeEach(() => fake.reset());

  it('a failing rename: io, temporary file removed, the old content still readable', async () => {
    await storage.writeText('/work/a.txt', 'old');
    const cause = fake.failOn('rename');
    const error = await errorOf(storage.writeText('/work/a.txt', 'new'));
    expect(error.code).toBe('io');
    expect(error.cause).toBe(cause);
    expect(fake.names('/work')).toEqual(['a.txt']);
    expect(await storage.readText('/work/a.txt')).toBe('old');
    const tempPath = fsModule.writeTextFile.mock.calls.at(-1)?.[0];
    expect(fsModule.remove).toHaveBeenCalledWith(tempPath);
  });

  it('a failing writeTextFile to the temporary file: io, nothing left, the old content intact', async () => {
    await storage.writeText('/work/a.txt', 'old');
    fake.failOn('writeTextFile', (path) => path.endsWith('.tmp'));
    expect(await codeOf(storage.writeText('/work/a.txt', 'new'))).toBe('io');
    expect(fake.names('/work')).toEqual(['a.txt']);
    expect(await storage.readText('/work/a.txt')).toBe('old');
  });

  it('a failing writeFile (bytes): io, nothing left, the old content intact', async () => {
    await storage.writeBytes('/work/b.bin', new Uint8Array([0x6f]));
    fake.failOn('writeFile');
    expect(await codeOf(storage.writeBytes('/work/b.bin', new Uint8Array([0x6e])))).toBe('io');
    expect(fake.names('/work')).toEqual(['b.bin']);
    expect(await storage.readText('/work/b.bin')).toBe('o');
  });

  it('a failing cleanup does not hide the original io error', async () => {
    await storage.writeText('/work/a.txt', 'old');
    const cause = fake.failOn('rename');
    fake.failOn('remove');
    const error = await errorOf(storage.writeText('/work/a.txt', 'new'));
    expect(error.code).toBe('io');
    expect(error.cause).toBe(cause);
  });

  it('a failed write of a new file leaves no file and no temporary file', async () => {
    fake.failOn('rename');
    expect(await codeOf(storage.writeText('/work/new.txt', 'x'))).toBe('io');
    expect(fake.names('/work')).toEqual([]);
  });

  it('a successful write does not call remove', async () => {
    await storage.writeText('/work/a.txt', 'x');
    expect(fsModule.remove).not.toHaveBeenCalled();
  });
});

describe('pickDirectory', () => {
  async function dialogOpen(): Promise<ReturnType<typeof vi.fn>> {
    const dialog = await import('@tauri-apps/plugin-dialog');
    return dialog.open as unknown as ReturnType<typeof vi.fn>;
  }

  it('asks for a single directory and passes title and defaultPath only when given', async () => {
    const open = await dialogOpen();
    open.mockReset().mockResolvedValue('/home/u/proj');
    expect(await pickDirectory()).toBe('/home/u/proj');
    expect(open).toHaveBeenLastCalledWith({ directory: true, multiple: false, recursive: true });
    await pickDirectory({ title: 'Pick', defaultPath: '/home/u' });
    expect(open).toHaveBeenLastCalledWith({
      directory: true,
      multiple: false,
      recursive: true,
      title: 'Pick',
      defaultPath: '/home/u',
    });
  });

  it('always asks for a recursive scope, so subfolders of the chosen folder stay reachable', async () => {
    const open = await dialogOpen();
    open.mockReset().mockResolvedValue('/home/u/proj');
    await pickDirectory();
    await pickDirectory({ title: 'Pick', defaultPath: '/home/u' });
    expect(
      open.mock.calls.map(([options]) => (options as { recursive?: boolean }).recursive),
    ).toEqual([true, true]);
  });

  it('returns null when the user cancels', async () => {
    const open = await dialogOpen();
    open.mockReset().mockResolvedValue(null);
    expect(await pickDirectory()).toBeNull();
  });

  it('converts backslashes of Windows drive and UNC paths to "/"', async () => {
    const open = await dialogOpen();
    open.mockReset().mockResolvedValueOnce('C:\\Users\\me\\proj');
    expect(await pickDirectory()).toBe('C:/Users/me/proj');
    open.mockResolvedValueOnce('\\\\server\\share\\proj');
    expect(await pickDirectory()).toBe('//server/share/proj');
  });

  it('leaves a backslash in a POSIX path alone', async () => {
    const open = await dialogOpen();
    open.mockReset().mockResolvedValue('/home/u/we\\ird');
    expect(await pickDirectory()).toBe('/home/u/we\\ird');
  });
});
