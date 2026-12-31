import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { StorageErrorCode } from '@/common/types/storage/errors';
import { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';
import { STORAGE_ERROR } from '@/common/constants/storage/storage-error';
import { StorageError } from '@/storage/errors';

export interface StorageContractContext {
  adapter: StorageAdapter;
  /** An existing, empty directory the suite may fill; paths are built as join(root, ...). */
  root: string;
  /** Called after each test (e.g. deletes a temporary directory). */
  cleanup?: () => Promise<void> | void;
}

export type StorageContractFactory = () => Promise<StorageContractContext> | StorageContractContext;

async function expectCode(promise: Promise<unknown>, code: StorageErrorCode): Promise<void> {
  let caught: unknown;

  try {
    await promise;
  } catch (error) {
    caught = error;
  }

  expect(caught, `expected a StorageError with code ${code}, but the call resolved`).toBeInstanceOf(
    StorageError,
  );
  expect((caught as StorageError).code).toBe(code);
}

/** The behaviour every StorageAdapter implementation must have. See ../errors.ts for the code table. */
export function describeStorageContract(name: string, factory: StorageContractFactory): void {
  describe(`${name}: StorageAdapter contract`, () => {
    let context: StorageContractContext;
    let adapter: StorageAdapter;
    let at: (...parts: string[]) => string;

    beforeEach(async () => {
      context = await factory();
      adapter = context.adapter;
      at = (...parts) => adapter.join(context.root, ...parts);
    });

    afterEach(async () => {
      await context.cleanup?.();
    });

    describe('writeText / readText', () => {
      it('round-trips text, including empty and non-ASCII text', async () => {
        const file = at('a.txt');

        await adapter.writeText(file, 'hello\nworld');
        expect(await adapter.readText(file)).toBe('hello\nworld');
        await adapter.writeText(file, '');
        expect(await adapter.readText(file)).toBe('');
        await adapter.writeText(file, 'Привіт, світе — 你好 😀');
        expect(await adapter.readText(file)).toBe('Привіт, світе — 你好 😀');
      });

      it('overwrites completely: a shorter text leaves no tail of the longer one', async () => {
        const file = at('a.txt');

        await adapter.writeText(file, 'long long long text');
        await adapter.writeText(file, 'short');
        expect(await adapter.readText(file)).toBe('short');
      });

      it('leaves no temporary files next to the target', async () => {
        const file = at('a.txt');

        await adapter.writeText(file, 'one');
        await adapter.writeText(file, 'two');
        expect(await adapter.list(context.root)).toEqual([
          { name: 'a.txt', kind: STORAGE_ENTRY_KIND.file },
        ]);
      });

      it('fails with not_found when the parent directory is missing, and does not create it', async () => {
        await expectCode(adapter.writeText(at('nodir', 'a.txt'), 'x'), STORAGE_ERROR.notFound);
        expect(await adapter.exists(at('nodir'))).toBe(false);
      });

      it('fails with not_a_directory when the parent is a file, and keeps that file', async () => {
        const file = at('f');

        await adapter.writeText(file, 'keep');
        await expectCode(adapter.writeText(at('f', 'a.txt'), 'x'), STORAGE_ERROR.notADirectory);
        expect(await adapter.readText(file)).toBe('keep');
      });

      it('fails with io when the target is a directory, and keeps the directory', async () => {
        const dir = at('d');

        await adapter.mkdir(dir);
        await adapter.writeText(at('d', 'inner.txt'), 'inner');
        await expectCode(adapter.writeText(dir, 'x'), STORAGE_ERROR.io);
        expect(await adapter.list(dir)).toEqual([
          { name: 'inner.txt', kind: STORAGE_ENTRY_KIND.file },
        ]);
      });

      it('readText fails with not_found for a missing file', async () => {
        await expectCode(adapter.readText(at('missing.txt')), STORAGE_ERROR.notFound);
      });

      it('readText fails with io for a directory', async () => {
        const dir = at('d');

        await adapter.mkdir(dir);
        await expectCode(adapter.readText(dir), STORAGE_ERROR.io);
      });
    });

    describe('readBytes', () => {
      const samples: [string, number[]][] = [
        ['plain UTF-8', [0x68, 0x69, 0xd0, 0x9f]],
        ['UTF-8 with a BOM, kept', [0xef, 0xbb, 0xbf, 0x7b, 0x7d]],
        ['cp1251 text, not UTF-8', [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]],
        ['invalid UTF-8 with NUL', [0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0xc3, 0x28]],
        ['empty', []],
      ];

      it.each(samples)('returns the bytes exactly as written: %s', async (_name, values) => {
        const file = at('b.bin');

        await adapter.writeBytes(file, new Uint8Array(values));
        expect([...(await adapter.readBytes(file))]).toEqual(values);
      });

      it('returns the UTF-8 bytes of what writeText wrote', async () => {
        const file = at('t.txt');

        await adapter.writeText(file, 'Привіт 😀');
        expect([...(await adapter.readBytes(file))]).toEqual([
          ...new TextEncoder().encode('Привіт 😀'),
        ]);
      });

      it('hands out its own copy: changing the returned array changes nothing on disk', async () => {
        const file = at('b.bin');

        await adapter.writeBytes(file, new Uint8Array([1, 2]));
        (await adapter.readBytes(file))[0] = 9;
        expect([...(await adapter.readBytes(file))]).toEqual([1, 2]);
      });

      it('fails with not_found for a missing file and with io for a directory', async () => {
        await expectCode(adapter.readBytes(at('missing.bin')), STORAGE_ERROR.notFound);
        await adapter.mkdir(at('d'));
        await expectCode(adapter.readBytes(at('d')), STORAGE_ERROR.io);
      });
    });

    describe('writeBytes', () => {
      it('stores the bytes: UTF-8 bytes read back as text, empty bytes read back as ""', async () => {
        const file = at('b.bin');

        await adapter.writeBytes(file, new Uint8Array([0x68, 0x69]));
        expect(await adapter.readText(file)).toBe('hi');
        await adapter.writeBytes(file, new Uint8Array([0xd0, 0x9f]));
        expect(await adapter.readText(file)).toBe('П');
        await adapter.writeBytes(file, new Uint8Array(0));
        expect(await adapter.readText(file)).toBe('');
      });

      it('replaces text with bytes and bytes with text', async () => {
        const file = at('x');

        await adapter.writeText(file, 'a much longer text');
        await adapter.writeBytes(file, new Uint8Array([0x6f, 0x6b]));
        expect(await adapter.readText(file)).toBe('ok');
        await adapter.writeText(file, 'text again');
        expect(await adapter.readText(file)).toBe('text again');
      });

      it('keeps its own copy: changing the source array after the call changes nothing', async () => {
        const file = at('b.bin');
        const source = new Uint8Array([0x61, 0x62]);

        await adapter.writeBytes(file, source);
        source[0] = 0x7a;
        expect(await adapter.readText(file)).toBe('ab');
      });

      it('leaves no temporary files next to the target', async () => {
        await adapter.writeBytes(at('b.bin'), new Uint8Array([1]));
        expect(await adapter.list(context.root)).toEqual([
          { name: 'b.bin', kind: STORAGE_ENTRY_KIND.file },
        ]);
      });

      it('fails with not_found when the parent is missing, not_a_directory when it is a file, io on a directory', async () => {
        const bytes = new Uint8Array([1]);

        await expectCode(adapter.writeBytes(at('nodir', 'b.bin'), bytes), STORAGE_ERROR.notFound);
        await adapter.writeText(at('f'), 'keep');
        await expectCode(adapter.writeBytes(at('f', 'b.bin'), bytes), STORAGE_ERROR.notADirectory);
        await adapter.mkdir(at('d'));
        await expectCode(adapter.writeBytes(at('d'), bytes), STORAGE_ERROR.io);
        expect(await adapter.readText(at('f'))).toBe('keep');
      });
    });

    describe('exists', () => {
      it('is true for a file and a directory, false for a missing path', async () => {
        await adapter.writeText(at('f'), 'x');
        await adapter.mkdir(at('d'));
        expect(await adapter.exists(at('f'))).toBe(true);
        expect(await adapter.exists(at('d'))).toBe(true);
        expect(await adapter.exists(at('missing'))).toBe(false);
      });

      it('is false, without throwing, for a path below a file or below a missing directory', async () => {
        await adapter.writeText(at('f'), 'x');
        expect(await adapter.exists(at('f', 'child'))).toBe(false);
        expect(await adapter.exists(at('nodir', 'child'))).toBe(false);
      });
    });

    describe('mkdir', () => {
      it('creates nested directories recursively', async () => {
        await adapter.mkdir(at('a', 'b', 'c'));
        expect(await adapter.list(at('a'))).toEqual([{ name: 'b', kind: STORAGE_ENTRY_KIND.dir }]);
        expect(await adapter.list(at('a', 'b'))).toEqual([
          { name: 'c', kind: STORAGE_ENTRY_KIND.dir },
        ]);
      });

      it('is a no-op on an existing directory and keeps its content', async () => {
        const dir = at('d');

        await adapter.mkdir(dir);
        await adapter.writeText(at('d', 'f.txt'), 'keep');
        await adapter.mkdir(dir);
        await adapter.mkdir(at('d', 'sub'));
        await adapter.mkdir(at('d', 'sub'));
        expect(await adapter.readText(at('d', 'f.txt'))).toBe('keep');
        expect(await adapter.list(dir)).toEqual([
          { name: 'f.txt', kind: STORAGE_ENTRY_KIND.file },
          { name: 'sub', kind: STORAGE_ENTRY_KIND.dir },
        ]);
      });

      it('fails with already_exists when the path itself is a file, and keeps the file', async () => {
        const file = at('f');

        await adapter.writeText(file, 'keep');
        await expectCode(adapter.mkdir(file), STORAGE_ERROR.alreadyExists);
        expect(await adapter.readText(file)).toBe('keep');
      });

      it('fails with not_a_directory when an ancestor is a file, and creates nothing', async () => {
        await adapter.writeText(at('f'), 'keep');
        await expectCode(adapter.mkdir(at('f', 'sub', 'deeper')), STORAGE_ERROR.notADirectory);
        expect(await adapter.exists(at('f', 'sub'))).toBe(false);
      });
    });

    describe('list', () => {
      it('returns direct children only, with their kinds', async () => {
        await adapter.mkdir(at('d', 'inner'));
        await adapter.writeText(at('d', 'f.txt'), 'x');
        await adapter.writeText(at('d', 'inner', 'deep.txt'), 'x');
        expect(await adapter.list(at('d'))).toEqual([
          { name: 'f.txt', kind: STORAGE_ENTRY_KIND.file },
          { name: 'inner', kind: STORAGE_ENTRY_KIND.dir },
        ]);
      });

      it('sorts by UTF-16 code units, not by locale: digits, capitals, "_", lowercase', async () => {
        for (const name of ['c', 'a', '_x', 'B', '9', '10']) {
          await adapter.writeText(at(name), 'x');
        }

        const names = (await adapter.list(context.root)).map((entry) => entry.name);

        expect(names).toEqual(['10', '9', 'B', '_x', 'a', 'c']);
      });

      it('returns [] for an empty directory', async () => {
        const dir = at('empty');

        await adapter.mkdir(dir);
        expect(await adapter.list(dir)).toEqual([]);
      });

      it('fails with not_found for a missing directory', async () => {
        await expectCode(adapter.list(at('missing')), STORAGE_ERROR.notFound);
      });

      it('fails with not_a_directory for a file', async () => {
        const file = at('f');

        await adapter.writeText(file, 'x');
        await expectCode(adapter.list(file), STORAGE_ERROR.notADirectory);
      });
    });

    describe('remove', () => {
      it('removes a file and leaves its siblings', async () => {
        await adapter.writeText(at('a'), '1');
        await adapter.writeText(at('b'), '2');
        await adapter.remove(at('a'));
        expect(await adapter.exists(at('a'))).toBe(false);
        expect(await adapter.readText(at('b'))).toBe('2');
      });

      it('removes an empty directory', async () => {
        const dir = at('d');

        await adapter.mkdir(dir);
        await adapter.remove(dir);
        expect(await adapter.exists(dir)).toBe(false);
      });

      it('removes a non-empty directory with everything inside, and leaves siblings', async () => {
        await adapter.mkdir(at('d', 'sub'));
        await adapter.writeText(at('d', 'f.txt'), 'x');
        await adapter.writeText(at('d', 'sub', 'g.txt'), 'x');
        await adapter.writeText(at('d2'), 'sibling');
        await adapter.remove(at('d'));
        expect(await adapter.exists(at('d'))).toBe(false);
        expect(await adapter.exists(at('d', 'sub', 'g.txt'))).toBe(false);
        expect(await adapter.readText(at('d2'))).toBe('sibling');
      });

      it('a removed path can be created again, as a different kind', async () => {
        const path = at('x');

        await adapter.mkdir(path);
        await adapter.remove(path);
        await adapter.writeText(path, 'now a file');
        expect(await adapter.readText(path)).toBe('now a file');
      });

      it('fails with not_found for a missing path', async () => {
        await expectCode(adapter.remove(at('missing')), STORAGE_ERROR.notFound);
      });
    });

    describe('removeEmptyDir', () => {
      it('removes an empty directory and leaves its siblings', async () => {
        await adapter.mkdir(at('d'));
        await adapter.mkdir(at('d2'));
        await adapter.writeText(at('f'), 'keep');
        await adapter.removeEmptyDir(at('d'));
        expect(await adapter.exists(at('d'))).toBe(false);
        expect(await adapter.exists(at('d2'))).toBe(true);
        expect(await adapter.readText(at('f'))).toBe('keep');
      });

      it('removes a directory whose content was removed before', async () => {
        await adapter.mkdir(at('d', 'sub'));
        await adapter.writeText(at('d', 'f.txt'), 'x');
        await adapter.remove(at('d', 'sub'));
        await adapter.remove(at('d', 'f.txt'));
        await adapter.removeEmptyDir(at('d'));
        expect(await adapter.exists(at('d'))).toBe(false);
      });

      it('fails with not_empty for a directory with a file, and removes nothing', async () => {
        await adapter.mkdir(at('d'));
        await adapter.writeText(at('d', 'f.txt'), 'keep');
        await expectCode(adapter.removeEmptyDir(at('d')), STORAGE_ERROR.notEmpty);
        expect(await adapter.readText(at('d', 'f.txt'))).toBe('keep');
      });

      it('fails with not_empty for a directory with only an empty subdirectory, and removes nothing', async () => {
        await adapter.mkdir(at('d', 'sub'));
        await expectCode(adapter.removeEmptyDir(at('d')), STORAGE_ERROR.notEmpty);
        expect(await adapter.list(at('d'))).toEqual([
          { name: 'sub', kind: STORAGE_ENTRY_KIND.dir },
        ]);
      });

      it('fails with not_a_directory for a file, and keeps the file', async () => {
        await adapter.writeText(at('f'), 'keep');
        await expectCode(adapter.removeEmptyDir(at('f')), STORAGE_ERROR.notADirectory);
        expect(await adapter.readText(at('f'))).toBe('keep');
      });

      it('fails with not_found for a missing path', async () => {
        await expectCode(adapter.removeEmptyDir(at('missing')), STORAGE_ERROR.notFound);
        expect(await adapter.list(context.root)).toEqual([]);
      });

      it('fails with not_found for a path below a file, and keeps the file', async () => {
        await adapter.writeText(at('f'), 'keep');
        await expectCode(adapter.removeEmptyDir(at('f', 'x')), STORAGE_ERROR.notFound);
        expect(await adapter.readText(at('f'))).toBe('keep');
      });
    });

    // Optional in the contract: an adapter without the method has nothing to answer here.
    describe('fileMark', () => {
      const markOf = async (path: string) => adapter.fileMark?.(path);

      it('stays the same while the file is not written', async () => {
        if (adapter.fileMark === undefined) {
          return;
        }

        await adapter.writeText(at('f'), 'x');
        const mark = await markOf(at('f'));

        await adapter.readText(at('f'));
        await adapter.writeText(at('other'), 'x');

        expect(mark).toEqual(expect.any(String));
        expect(await markOf(at('f'))).toBe(mark);
      });

      it('changes after every writeText and writeBytes, of the same bytes too', async () => {
        if (adapter.fileMark === undefined) {
          return;
        }

        const marks: unknown[] = [];

        await adapter.writeText(at('f'), 'x');
        marks.push(await markOf(at('f')));
        await adapter.writeText(at('f'), 'x');
        marks.push(await markOf(at('f')));
        await adapter.writeBytes(at('f'), new Uint8Array([0x78]));
        marks.push(await markOf(at('f')));
        await adapter.writeBytes(at('f'), new Uint8Array([0x78]));
        marks.push(await markOf(at('f')));

        expect(marks).not.toContain(null);
        expect(new Set(marks).size).toBe(4);
      });

      it('is null for a folder, a missing path, a removed file and a path below a file', async () => {
        if (adapter.fileMark === undefined) {
          return;
        }

        await adapter.mkdir(at('d'));
        await adapter.writeText(at('f'), 'x');
        await adapter.writeText(at('gone'), 'x');
        await adapter.remove(at('gone'));

        expect(await markOf(at('d'))).toBeNull();
        expect(await markOf(at('missing'))).toBeNull();
        expect(await markOf(at('gone'))).toBeNull();
        expect(await markOf(at('f', 'child'))).toBeNull();
      });
    });

    describe('join', () => {
      it('returns a string synchronously, not a Promise', () => {
        const joined: unknown = adapter.join('a', 'b');

        expect(typeof joined).toBe('string');
        expect(joined).not.toBeInstanceOf(Promise);
      });

      it('joins parts with a single "/"', async () => {
        expect(adapter.join('a', 'b', 'c')).toBe('a/b/c');
        expect(adapter.join('a')).toBe('a');
      });

      it('skips empty parts and collapses extra separators', async () => {
        expect(adapter.join('a', '', 'b')).toBe('a/b');
        expect(adapter.join('a/', 'b')).toBe('a/b');
        expect(adapter.join('a', '/b')).toBe('a/b');
        expect(adapter.join('a//b', 'c/')).toBe('a/b/c');
      });

      it('keeps a leading "/" of the first part only', async () => {
        expect(adapter.join('/a', 'b')).toBe('/a/b');
        expect(adapter.join('/', 'a')).toBe('/a');
        expect(adapter.join('/')).toBe('/');
        expect(adapter.join('', '/a')).toBe('/a');
      });

      it('gives "" for no parts or only empty parts', async () => {
        expect(adapter.join()).toBe('');
        expect(adapter.join('', '')).toBe('');
      });
    });
  });
}
