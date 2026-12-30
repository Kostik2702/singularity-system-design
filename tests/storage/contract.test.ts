// @vitest-environment node
// The adapter contract and atomic writes, in memory and on a real disk.
// See docs/code/storage.md, "Paths and adapters".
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

// A leading BOM is read alike in memory and on disk, the way TextDecoder in Tauri reads it.
describe.each(BACKENDS)('BOM on read, $name', ({ create }) => {
  const BOM = [0xef, 0xbb, 0xbf];
  const cases: [string, number[], string, number[]][] = [
    ['one BOM + text', [...BOM, 0x7b, 0x7d], '{}', [...BOM, 0x7b, 0x7d]],
    [
      'two BOMs in a row: exactly one is stripped',
      [...BOM, ...BOM, 0x41],
      '\uFEFFA',
      [...BOM, ...BOM, 0x41],
    ],
    ['only a BOM', BOM, '', BOM],
    ['no BOM (control)', [0x7b, 0x7d], '{}', [0x7b, 0x7d]],
  ];

  const rows = cases.map(([name, bytes, text, kept]) => [name, { bytes, text, kept }] as const);

  it.each(rows)(
    '%s: readText without U+FEFF, readBytes with the BOM',
    async (_, { bytes, text, kept }) => {
      const backend = await create();

      try {
        const file = backend.adapter.join(backend.root, 'bom.json');

        await backend.adapter.writeBytes(file, new Uint8Array(bytes));
        expect(await backend.adapter.readText(file)).toBe(text);
        expect([...(await backend.adapter.readBytes(file))]).toEqual(kept);
      } finally {
        await backend.cleanup();
      }
    },
  );
});

describe.each(BACKENDS)('atomic write, $name', ({ create }) => {
  it('a failed write over an existing file: the earlier text is intact, no temporary files, code io', async () => {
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

  it('a failed write of a new file: the file did not appear', async () => {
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

  it('a failed writeBytes over a file: the earlier bytes are intact', async () => {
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

  it('after a failure the next write passes and replaces the file as a whole', async () => {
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

  it('a reader during an overwrite sees either the whole old or the whole new text, never a mix', async () => {
    const backend = await create();

    try {
      const { adapter, root } = backend;
      const file = adapter.join(root, 'big.txt');
      const first = 'A'.repeat(512 * 1024);
      const second = 'B'.repeat(512 * 1024);

      await adapter.writeText(file, first);
      let isDone = false;
      const writer = (async () => {
        for (let i = 0; i < 20; i += 1) {
          await adapter.writeText(file, i % 2 === 0 ? second : first);
        }

        isDone = true;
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

      while (!isDone) {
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

describe('atomicity: the process is killed in the middle of a write (disk only)', () => {
  it('the temporary file stays as litter, the target file is intact and readable', async () => {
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

      // The stand itself: the cut really left a half written temp file.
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

describe('join: one specification for memory, disk and the shared function', () => {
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

describe('test setup', () => {
  afterAll(() => {
    expect(leftoverTempDirs()).toEqual([]);
  });

  it('temporary disk folders are created and cleaned up', async () => {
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
 * An adapter whose next write fails. On disk it fails after the temp file is written and before the rename,
 * where a real write breaks.
 */
function armOneFailure(backend: Backend): StorageAdapter {
  if (backend.name === 'memory') {
    (backend.adapter as MemoryStorage).failNextWrite();

    return backend.adapter;
  }

  let isArmed = true;

  return new NodeFsAdapter({
    onBeforeRename: () => {
      if (isArmed) {
        isArmed = false;

        throw new Error('disk full');
      }
    },
  });
}
