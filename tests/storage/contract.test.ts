// @vitest-environment node
// Контракт хранилища (docs/test-plan.md §5, п.1 и п.7): набор describeStorageContract на памяти и на
// настоящем диске (свой адаптер tests/storage/node-fs-adapter.ts), плюс атомарность записи.
import { afterAll, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { describeStorageContract } from '@/storage/adapters/contract';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { joinPath } from '@/storage/adapter';
import { codeOf } from '@/storage/testing/results';
import { NodeFsAdapter, SimulatedCrash } from './node-fs-adapter';
import {
  BACKENDS,
  createDiskBackend,
  createMemoryBackend,
  leftoverTempDirs,
  type Backend,
} from './support';

describeStorageContract('memory', async () => {
  const adapter = new MemoryStorage();

  await adapter.mkdir('/contract');

  return { adapter, root: '/contract' };
});

describeStorageContract('node fs on a temporary directory', async () => {
  const backend = await createDiskBackend();

  return { adapter: backend.adapter, root: backend.root, cleanup: () => backend.cleanup() };
});

// SSD-586: ведущий BOM читается одинаково на памяти и на диске (как TextDecoder в Tauri).
describe.each(BACKENDS)('BOM при чтении, $name', ({ create }) => {
  const BOM = [0xef, 0xbb, 0xbf];
  const cases: [string, number[], string, number[]][] = [
    ['один BOM + текст', [...BOM, 0x7b, 0x7d], '{}', [...BOM, 0x7b, 0x7d]],
    ['два BOM подряд: снят ровно один', [...BOM, ...BOM, 0x41], '\uFEFFA', [...BOM, ...BOM, 0x41]],
    ['только BOM', BOM, '', BOM],
    ['без BOM (контроль)', [0x7b, 0x7d], '{}', [0x7b, 0x7d]],
  ];

  it.each(cases)('%s: readText без U+FEFF, readBytes с BOM', async (_, bytes, text, kept) => {
    const backend = await create();

    try {
      const file = backend.adapter.join(backend.root, 'bom.json');

      await backend.adapter.writeBytes(file, new Uint8Array(bytes));
      expect(await backend.adapter.readText(file)).toBe(text);
      expect([...(await backend.adapter.readBytes(file))]).toEqual(kept);
    } finally {
      await backend.cleanup();
    }
  });
});

describe.each(BACKENDS)('атомарность записи, $name', ({ create }) => {
  it('отказ записи поверх существующего файла: прежний текст цел, временных файлов нет, код io', async () => {
    const backend = await create();

    try {
      const file = backend.adapter.join(backend.root, 'data.json');

      await backend.adapter.writeText(file, 'OLD CONTENT');
      const failing = armOneFailure(backend);

      await expectIo(failing.writeText(file, 'NEW CONTENT'));
      expect(await backend.readRaw(file)).toBe('OLD CONTENT');
      expect(await backend.adapter.list(backend.root)).toEqual([
        { name: 'data.json', kind: 'file' },
      ]);
    } finally {
      await backend.cleanup();
    }
  });

  it('отказ записи нового файла: файл не появился', async () => {
    const backend = await create();

    try {
      const file = backend.adapter.join(backend.root, 'new.json');

      await expectIo(armOneFailure(backend).writeText(file, 'X'));
      expect(await backend.adapter.exists(file)).toBe(false);
      expect(await backend.adapter.list(backend.root)).toEqual([]);
    } finally {
      await backend.cleanup();
    }
  });

  it('отказ writeBytes поверх файла: прежние байты целы', async () => {
    const backend = await create();

    try {
      const file = backend.adapter.join(backend.root, 'b.bin');

      await backend.adapter.writeBytes(file, new Uint8Array([0x6f, 0x6c, 0x64]));
      await expectIo(armOneFailure(backend).writeBytes(file, new Uint8Array([0x6e, 0x65, 0x77])));
      expect(await backend.readRaw(file)).toBe('old');
    } finally {
      await backend.cleanup();
    }
  });

  it('после неудачи следующая запись проходит и заменяет файл целиком', async () => {
    const backend = await create();

    try {
      const file = backend.adapter.join(backend.root, 'again.txt');

      await backend.adapter.writeText(file, 'v1');
      const failing = armOneFailure(backend);

      await expectIo(failing.writeText(file, 'v2'));
      await failing.writeText(file, 'v3');
      expect(await backend.readRaw(file)).toBe('v3');
      expect(await backend.adapter.list(backend.root)).toEqual([
        { name: 'again.txt', kind: 'file' },
      ]);
    } finally {
      await backend.cleanup();
    }
  });

  it('читатель во время перезаписи видит либо целый старый, либо целый новый текст, не смесь', async () => {
    const backend = await create();

    try {
      const { adapter, root } = backend;
      const file = adapter.join(root, 'big.txt');
      const first = 'A'.repeat(512 * 1024);
      const second = 'B'.repeat(512 * 1024);

      await adapter.writeText(file, first);
      let done = false;
      const writer = (async () => {
        for (let i = 0; i < 20; i += 1) {
          await adapter.writeText(file, i % 2 === 0 ? second : first);
        }

        done = true;
      })();

      const versionOf = (text: string) => {
        if (text === first) {
          return 'A';
        }

        if (text === second) {
          return 'B';
        }

        return 'MIXED';
      };

      const seen = new Set<string>();
      let reads = 0;

      while (!done) {
        const text = await adapter.readText(file);

        reads += 1;
        expect(text.length).toBe(first.length);
        seen.add(versionOf(text));
      }

      await writer;
      expect(reads).toBeGreaterThan(0);
      expect([...seen].filter((entry) => entry === 'MIXED')).toEqual([]);
    } finally {
      await backend.cleanup();
    }
  });
});

describe('атомарность: обрыв процесса посреди записи (только диск)', () => {
  it('временный файл остаётся мусором, целевой файл цел и читается', async () => {
    const backend = await createDiskBackend();

    try {
      const file = backend.adapter.join(backend.root, 'settings.json');

      await backend.adapter.writeText(file, '{"old":true}');
      const crashing = new NodeFsAdapter({
        onBeforeRename: () => {
          throw new SimulatedCrash('process killed');
        },
      });

      await expect(crashing.writeText(file, '{"new":true}')).rejects.toBeInstanceOf(SimulatedCrash);
      expect(await backend.readRaw(file)).toBe('{"old":true}');
      const debris = (await backend.adapter.list(backend.root)).filter(
        (entry) => entry.name !== 'settings.json',
      );

      // Проверка самого стенда: обрыв действительно оставил недописанный временный файл.
      expect(debris).toHaveLength(1);
      expect(debris[0]?.kind).toBe('file');
      expect(
        await backend.readRaw(backend.adapter.join(backend.root, debris[0]?.name ?? '?')),
      ).toBe('{"new":true}');
    } finally {
      await backend.cleanup();
    }
  });
});

describe('join: единая спецификация на памяти, диске и общей функции', () => {
  const cases: [string[], string][] = [
    [['a', 'b'], 'a/b'],
    [['/a/', '/b//c/'], '/a/b/c'],
    [['', '/a'], '/a'],
    [['a', '/b'], 'a/b'],
    [['a', '..', 'b'], 'a/../b'],
    [['.', 'a'], './a'],
    [[], ''],
    [['', ''], ''],
    [['/'], '/'],
  ];

  it.each(cases)('join(%j) = %j', async (parts, expected) => {
    const memory = await createMemoryBackend();
    const disk = new NodeFsAdapter();

    expect(memory.adapter.join(...parts)).toBe(expected);
    expect(disk.join(...parts)).toBe(expected);
    expect(joinPath(...parts)).toBe(expected);
  });
});

describe('стенд', () => {
  afterAll(() => {
    // Все временные папки убраны после каждого теста.
    expect(leftoverTempDirs()).toEqual([]);
  });
  it('временные папки диска создаются и убираются', async () => {
    const backend = await createDiskBackend();

    expect(await backend.adapter.exists(backend.root)).toBe(true);
    await backend.cleanup();
    expect(await backend.adapter.exists(backend.root)).toBe(false);
  });
});

async function expectIo(promise: Promise<unknown>): Promise<void> {
  expect(await codeOf(promise)).toBe('io');
}

/**
 * Адаптер, у которого ближайшая запись упадёт. Память: штатный failNextWrite хранилища. Диск: свой адаптер
 * с отказом после записи временного файла и до переименования (то место, где настоящая запись рвётся).
 */
function armOneFailure(backend: Backend): StorageAdapter {
  if (backend.name === 'memory') {
    (backend.adapter as MemoryStorage).failNextWrite();

    return backend.adapter;
  }

  let armed = true;

  return new NodeFsAdapter({
    onBeforeRename: () => {
      if (armed) {
        armed = false;

        throw new Error('disk full');
      }
    },
  });
}
