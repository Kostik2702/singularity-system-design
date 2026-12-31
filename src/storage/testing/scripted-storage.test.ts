import { describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import { codeOf, unwrap } from './results';
import { ScriptedStorage } from './scripted-storage';
import { nextTask } from './tasks';

async function setup() {
  const inner = new MemoryStorage();

  await inner.mkdir('/d');
  await inner.writeText('/d/a.txt', 'old');

  return { inner, storage: new ScriptedStorage(inner) };
}

describe('ScriptedStorage: without a script', () => {
  it('passes every operation to the inner storage and logs it', async () => {
    const { inner, storage } = await setup();

    await storage.writeText('/d/b.txt', 'text');
    await storage.writeBytes('/d/c.bin', new Uint8Array([1, 2]));
    await storage.mkdir('/d/sub');
    expect(await storage.readText('/d/b.txt')).toBe('text');
    expect(await storage.exists('/d/c.bin')).toBe(true);
    expect((await storage.list('/d')).map((entry) => entry.name)).toEqual([
      'a.txt',
      'b.txt',
      'c.bin',
      'sub',
    ]);
    await storage.remove('/d/b.txt');
    expect(await inner.exists('/d/b.txt')).toBe(false);
    expect(storage.join('/d', 'x')).toBe('/d/x');
    expect(storage.log.map((call) => `${call.op} ${call.path}`)).toEqual([
      'writeText /d/b.txt',
      'writeBytes /d/c.bin',
      'mkdir /d/sub',
      'readText /d/b.txt',
      'exists /d/c.bin',
      'list /d',
      'remove /d/b.txt',
    ]);
  });

  it('passes the errors of the inner storage on', async () => {
    const { storage } = await setup();

    expect(await codeOf(storage.readText('/d/none.txt'))).toBe('not_found');
  });
});

describe('ScriptedStorage.removeEmptyDir', () => {
  it('goes to removeEmptyDir of the inner storage, never to its remove, and logs the op', async () => {
    const { inner, storage } = await setup();

    await inner.mkdir('/d/empty');
    await inner.mkdir('/d/full');
    await inner.writeText('/d/full/keep.txt', 'keep');
    const removeEmptyDir = vi.spyOn(inner, 'removeEmptyDir');
    const remove = vi.spyOn(inner, 'remove');

    await storage.removeEmptyDir('/d/empty');
    expect(await codeOf(storage.removeEmptyDir('/d/full'))).toBe('not_empty');

    expect(removeEmptyDir.mock.calls).toEqual([['/d/empty'], ['/d/full']]);
    expect(remove).not.toHaveBeenCalled();
    expect(await inner.exists('/d/empty')).toBe(false);
    expect(await inner.readText('/d/full/keep.txt')).toBe('keep');
    expect(storage.log).toEqual([
      { op: 'removeEmptyDir', path: '/d/empty' },
      { op: 'removeEmptyDir', path: '/d/full' },
    ]);
  });

  it('is scripted by its own op: failOn("removeEmptyDir") fails it before the inner storage, failOn("remove") does not', async () => {
    const { inner, storage } = await setup();

    await inner.mkdir('/d/empty');
    storage.failOn('remove');
    await storage.removeEmptyDir('/d/empty');
    expect(await inner.exists('/d/empty')).toBe(false);

    await inner.mkdir('/d/again');
    storage.failOn('removeEmptyDir');
    expect(await codeOf(storage.removeEmptyDir('/d/again'))).toBe('io');
    expect(await inner.exists('/d/again')).toBe(true);
  });
});

describe('ScriptedStorage.failOn', () => {
  it('fails the next call with io and leaves the inner storage untouched; the call after it succeeds', async () => {
    const { inner, storage } = await setup();

    storage.failOn('writeText');

    expect(await codeOf(storage.writeText('/d/a.txt', 'new'))).toBe('io');
    expect(await inner.readText('/d/a.txt')).toBe('old');
    await storage.writeText('/d/a.txt', 'new');
    expect(await inner.readText('/d/a.txt')).toBe('new');
  });

  it('counts only the calls of its operation', async () => {
    const { storage } = await setup();

    storage.failOn('writeText', { times: 2 });

    expect(await storage.readText('/d/a.txt')).toBe('old');
    expect(await codeOf(storage.writeText('/d/a.txt', '1'))).toBe('io');
    expect(await storage.exists('/d/a.txt')).toBe(true);
    expect(await codeOf(storage.writeText('/d/a.txt', '2'))).toBe('io');
    expect(await codeOf(storage.writeText('/d/a.txt', '3'))).toBe('resolved');
  });

  it('a string matches by prefix, a function by its answer; other paths are not affected', async () => {
    const { storage } = await setup();

    storage.failOn('writeText', { match: '/d/a', times: Infinity });
    storage.failOn('remove', { match: (path) => path.endsWith('.bin'), times: Infinity });
    await storage.writeText('/d/c.bin', 'x');

    expect(await codeOf(storage.writeText('/d/a.txt', 'x'))).toBe('io');
    expect(await codeOf(storage.writeText('/d/b.txt', 'x'))).toBe('resolved');
    expect(await codeOf(storage.remove('/d/c.bin'))).toBe('io');
    expect(await codeOf(storage.remove('/d/b.txt'))).toBe('resolved');
  });

  it('Infinity fails until clearFailures()', async () => {
    const { storage } = await setup();

    storage.failOn('readText', { times: Infinity });

    for (let i = 0; i < 3; i++) {
      expect(await codeOf(storage.readText('/d/a.txt'))).toBe('io');
    }

    storage.clearFailures();
    expect(await storage.readText('/d/a.txt')).toBe('old');
  });

  it('rejects with the given error, and a failed call is still logged', async () => {
    const { storage } = await setup();
    const error = new Error('disk gone');

    storage.failOn('list', { times: 1, error });

    await expect(storage.list('/d')).rejects.toBe(error);
    expect(storage.log).toEqual([{ op: 'list', path: '/d' }]);
  });

  it('names the operation and the path in the message of the default error', async () => {
    const { storage } = await setup();

    storage.failOn('mkdir');

    const error = await storage.mkdir('/d/x').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(StorageError);
    expect(error).toMatchObject({ code: 'io', path: '/d/x' });
    expect((error as StorageError).message).toContain('mkdir');
  });
});

describe('ScriptedStorage.hold', () => {
  it('parks the call before the inner storage until release()', async () => {
    const { inner, storage } = await setup();
    const gate = storage.hold('writeText', '/d/');

    const writing = storage.writeText('/d/a.txt', 'new');

    await gate.reached;
    await nextTask();
    expect(await inner.readText('/d/a.txt')).toBe('old');

    gate.release();
    await writing;
    expect(await inner.readText('/d/a.txt')).toBe('new');
  });

  it('holds one call only: the next one goes through, other operations and paths are not held', async () => {
    const { inner, storage } = await setup();
    const gate = storage.hold('writeText', '/d/a');

    expect(await storage.readText('/d/a.txt')).toBe('old');
    await storage.writeText('/d/b.txt', 'free');
    const held = storage.writeText('/d/a.txt', 'held');

    await gate.reached;
    await storage.writeText('/d/a2.txt', 'second one passes');
    expect(await inner.readText('/d/a2.txt')).toBe('second one passes');

    gate.release();
    await held;
    expect(await inner.readText('/d/a.txt')).toBe('held');
  });

  it('fail() rejects the parked call and the inner storage is never reached', async () => {
    const { inner, storage } = await setup();
    const gate = storage.hold('writeText');

    const writing = codeOf(storage.writeText('/d/a.txt', 'new'));

    await gate.reached;
    gate.fail();

    expect(await writing).toBe('io');
    expect(await inner.readText('/d/a.txt')).toBe('old');
  });

  it('fail() with an error rejects with that error, also when it comes before the call', async () => {
    const { storage } = await setup();
    const gate = storage.hold('readText');
    const error = new Error('gone');

    gate.fail(error);

    await expect(storage.readText('/d/a.txt')).rejects.toBe(error);
  });

  it('a failure scripted for the same call wins over the hold, which stays for the next call', async () => {
    const { storage } = await setup();
    const gate = storage.hold('writeText');

    storage.failOn('writeText');

    expect(await codeOf(storage.writeText('/d/a.txt', '1'))).toBe('io');
    const second = storage.writeText('/d/a.txt', '2');

    await gate.reached;
    gate.release();
    await second;
    expect(await storage.readText('/d/a.txt')).toBe('2');
  });
});

describe('ScriptedStorage.fileMark', () => {
  it('answers with the mark of the inner storage and logs the call', async () => {
    const { inner, storage } = await setup();
    const mark = await storage.fileMark('/d/a.txt');

    expect(mark).toEqual(expect.any(String));
    expect(mark).toBe(await inner.fileMark('/d/a.txt'));
    expect(storage.log).toEqual([{ op: 'fileMark', path: '/d/a.txt' }]);
  });

  it('answers null when the inner storage has no such method', async () => {
    const { inner } = await setup();
    const storage = new ScriptedStorage(Object.assign(inner, { fileMark: undefined }));

    expect(await storage.fileMark('/d/a.txt')).toBeNull();
  });

  it('can be failed and held', async () => {
    const { storage } = await setup();

    storage.failOn('fileMark');
    expect(await codeOf(storage.fileMark('/d/a.txt'))).toBe('io');
    const gate = storage.hold('fileMark');
    const marked = storage.fileMark('/d/a.txt');

    await gate.reached;
    await storage.remove('/d/a.txt');
    gate.release();

    expect(await marked).toBeNull();
  });

  it.each(['by-hand', null])('answers %j set by hand until it is cleared', async (mark) => {
    const { storage } = await setup();
    const own = await storage.fileMark('/d/a.txt');

    storage.setFileMark('/d/a.txt', mark);
    await storage.writeText('/d/a.txt', 'new');
    await storage.writeText('/d/b.txt', 'new');

    expect(await storage.fileMark('/d/a.txt')).toBe(mark);
    expect(await storage.fileMark('/d/b.txt')).not.toBe(mark);
    storage.clearFileMark('/d/a.txt');
    expect(await storage.fileMark('/d/a.txt')).not.toBe(own);
    expect(await storage.fileMark('/d/a.txt')).toEqual(expect.any(String));
  });
});

describe('ScriptedStorage.failOn with isAfterInner', () => {
  it('writes to the inner storage and rejects all the same, once', async () => {
    const { inner, storage } = await setup();

    storage.failOn('writeText', { isAfterInner: true });

    expect(await codeOf(storage.writeText('/d/a.txt', 'new'))).toBe('io');
    expect(await inner.readText('/d/a.txt')).toBe('new');
    expect(await codeOf(storage.writeText('/d/a.txt', 'next'))).toBe('resolved');
  });

  it('rejects with the given error', async () => {
    const { storage } = await setup();
    const error = new Error('late');

    storage.failOn('writeText', { isAfterInner: true, error });

    await expect(storage.writeText('/d/a.txt', 'new')).rejects.toBe(error);
  });
});

describe('results', () => {
  it('unwrap returns the value of an ok result and throws for an error result', () => {
    expect(unwrap({ ok: true, value: 7 })).toBe(7);
    expect(() => unwrap({ ok: false, error: { code: 'io', path: '/p' } })).toThrow(
      'expected ok, got {"code":"io","path":"/p"}',
    );
  });

  it('codeOf gives the code of a StorageError, "resolved" for a fulfilled promise, and rethrows anything else', async () => {
    expect(await codeOf(Promise.resolve(1))).toBe('resolved');
    expect(await codeOf(Promise.reject(new StorageError('not_found', 'x')))).toBe('not_found');
    const other = new Error('not ours');

    await expect(codeOf(Promise.reject(other))).rejects.toBe(other);
  });
});
