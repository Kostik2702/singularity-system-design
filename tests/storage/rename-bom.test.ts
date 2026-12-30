// @vitest-environment node
// The rollback of renameSchema puts the schema file back byte for byte: it is built by hand with a BOM, broken UTF-8
// and CRLF, and read through `fs`. A successful rename writes UTF-8 without BOM, which pins old behaviour.
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { SLICED_ABOVE_CHARS } from '@/storage/adapters/encode-sliced';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createTauriStorage } from '@/storage/adapters/tauri';
import { fake } from '@/storage/adapters/tauri/fake-plugin-fs';
import {
  createProject,
  createSchema,
  loadSchema,
  openProject,
  renameSchema,
} from '@/storage/projects';
import { codeOf, unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { NodeFsAdapter } from './node-fs-adapter';
import { CLOCK_1, CLOCK_2, createDiskBackend, json, type Backend } from './support';

// The fake fs plugin puts the Tauri commands on `window`, which the node environment lacks
vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});

vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
/** Not UTF-8: a lone 0xFF and the start of a two-byte character with no continuation */
const BROKEN = Buffer.from([0xff, 0xc3, 0x28]);
const LABEL = 'Сервис';

/** A schema document with a node label and a field the format does not know. */
function docOf(id: string, label = LABEL): Record<string, unknown> {
  return {
    formatVersion: 1,
    id,
    kind: 'architecture',
    name: 'Alpha',
    nodes: [{ id: 'nod_1', type: 'service', name: label }],
    edges: [],
    layout: { nodes: { nod_1: { x: 10, y: 20 } }, edges: {} },
    xKeep: [1, 'два'],
  };
}

/** Inserts the bytes right after the first occurrence of `marker`. */
function insertAfter(bytes: Buffer, marker: string, extra: Buffer): Buffer {
  const at = bytes.indexOf(marker);

  if (at < 0) {
    throw new Error(`no "${marker}" in the fixture`);
  }

  const cut = at + Buffer.byteLength(marker);

  return Buffer.concat([bytes.subarray(0, cut), extra, bytes.subarray(cut)]);
}

function plain(id: string): Buffer {
  return Buffer.from(JSON.stringify(docOf(id), null, 2));
}

function handMade(id: string): Buffer {
  return Buffer.from(`\r\n${JSON.stringify(docOf(id), null, 7).replaceAll('\n', '\r\n')}\r\n\r\n`);
}

const FILES: { file: string; make: (id: string) => Buffer }[] = [
  { file: 'a leading BOM', make: (id) => Buffer.concat([BOM, plain(id)]) },
  { file: 'no BOM', make: plain },
  { file: 'two BOMs in a row', make: (id) => Buffer.concat([BOM, BOM, plain(id)]) },
  { file: 'CRLF and a hand-made layout', make: handMade },
  { file: 'invalid UTF-8 in the name', make: (id) => insertAfter(plain(id), 'Alp', BROKEN) },
  { file: 'invalid UTF-8 in a node label', make: (id) => insertAfter(plain(id), 'Сер', BROKEN) },
  {
    file: 'a BOM, CRLF and invalid UTF-8 together',
    make: (id) => Buffer.concat([BOM, insertAfter(handMade(id), 'Сер', BROKEN)]),
  },
];

describe('renameSchema on a real disk', () => {
  let backend: Backend;
  let storage: ScriptedStorage;
  let project: Project;
  let id: string;
  let manifest: string;
  let file: string;

  beforeEach(async () => {
    backend = await createDiskBackend();
    const made = unwrap(
      await createProject(backend.adapter, { root: backend.root, name: 'Chat' }, CLOCK_1),
    );
    const created = unwrap(
      await createSchema({ adapter: backend.adapter, project: made }, 'Alpha', CLOCK_1),
    );

    id = created.schema.id;
    manifest = path.join(made.dir, 'project.json');
    file = path.join(made.dir, 'schemas/alpha.json');
    project = unwrap(await openProject(backend.adapter, made.dir));
    storage = new ScriptedStorage(backend.adapter);
  });

  afterEach(async () => {
    await fs.chmod(project.dir, 0o755);
    await backend.cleanup();
  });

  const rename = (name: string) =>
    renameSchema({ adapter: storage, project }, { schemaId: id, name }, CLOCK_2);
  const opsOn = (at: string) => storage.log.filter((call) => call.path === at).map(({ op }) => op);
  const writesOn = (at: string) => opsOn(at).filter((op) => op.startsWith('write'));
  const readsOn = (at: string) => opsOn(at).filter((op) => op.startsWith('read'));

  /** How project.json refuses: the scenario runs the rename itself and gives the result and the awaited error. */
  const REFUSALS: {
    refusal: string;
    run: () => ReturnType<typeof rename>;
    error: () => unknown;
  }[] = [
    {
      refusal: 'the write of project.json fails',
      run: () => {
        storage.failOn('writeText', { match: manifest });

        return rename('Renamed');
      },
      error: () => ({ code: 'io', path: manifest, storageCode: 'io' }),
    },
    {
      refusal: 'the system refuses the write (a read-only project folder)',
      run: async () => {
        await fs.chmod(project.dir, 0o555);
        // Control: under root the permissions do not apply, and the case would check nothing
        await expect(fs.writeFile(path.join(project.dir, 'probe'), '')).rejects.toMatchObject({
          code: 'EACCES',
        });

        return rename('Renamed');
      },
      error: () => ({ code: 'io', path: manifest, storageCode: 'io' }),
    },
    {
      refusal: 'project.json breaks after the check, before its write',
      run: async () => {
        const parked = storage.hold('writeText', file);
        const renaming = rename('Renamed');

        await parked.reached;
        await fs.writeFile(manifest, '{bad');
        parked.release();

        return renaming;
      },
      error: () => ({ code: 'manifest_unreadable', reason: 'corrupt', path: manifest }),
    },
  ];

  describe.each(REFUSALS.map((entry) => [entry.refusal, entry] as const))(
    '%s',
    (_refusal, { run, error }) => {
      it.each(FILES)('a schema file with $file is put back byte for byte', async ({ make }) => {
        const original = make(id);

        await fs.writeFile(file, original);

        const result = await run();

        expect(result).toEqual({ ok: false, error: error() });
        expect([...(await fs.readFile(file))]).toEqual([...original]);
        // The file really was replaced and put back; it was read before the write and again before the rollback
        expect(writesOn(file)).toHaveLength(2);
        expect(readsOn(file)).toHaveLength(2);
        expect(await fs.readdir(path.dirname(file))).toEqual(['alpha.json']);
      });
    },
  );

  it('the rollback of a file with a BOM fails too: the original error, a whole document, the queue goes on', async () => {
    await fs.writeFile(file, Buffer.concat([BOM, plain(id)]));
    storage.failOn('writeText', { match: manifest });
    storage.failOn('writeBytes', { match: file, times: 1, error: new Error('rollback refused') });

    await expect(rename('Renamed')).resolves.toEqual({
      ok: false,
      error: { code: 'io', path: manifest, storageCode: 'io' },
    });

    expect(writesOn(file)).toHaveLength(2);
    expect(json(await fs.readFile(file, 'utf8'))).toEqual({ ...docOf(id), name: 'Renamed' });
    unwrap(await rename('Again'));
    expect(json(await fs.readFile(file, 'utf8'))['name']).toBe('Again');
  });

  it.each(FILES)('a rename that succeeds, $file: valid UTF-8 without a BOM', async (entry) => {
    const original = entry.make(id);

    await fs.writeFile(file, original);

    unwrap(await rename('Renamed'));

    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      await fs.readFile(file),
    );
    // The broken bytes of the label are read as U+FFFD, one for 0xFF and one for 0xC3; 0x28 is a bracket
    const label = original.includes(Buffer.concat([Buffer.from('Сер'), BROKEN]))
      ? 'Сер\uFFFD\uFFFD(вис'
      : LABEL;

    expect(json(text)).toEqual({ ...docOf(id, label), name: 'Renamed' });
    expect(writesOn(file)).toEqual(['writeText']);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(reopened.manifest.schemas.map((schema) => schema.name)).toEqual(['Renamed']);
    expect(unwrap(await loadSchema(storage, reopened, id)).name).toBe('Renamed');
  });

  it.each([
    ['three BOMs in a row', () => Buffer.concat([BOM, BOM, BOM, plain(id)])],
    ['UTF-16', () => Buffer.from(`\uFEFF${JSON.stringify(docOf(id))}`, 'utf16le')],
    ['invalid bytes outside a string', () => insertAfter(plain(id), '{', BROKEN)],
  ])('%s: corrupt, ahead of a broken project.json, nothing written', async (_file, make) => {
    const original = make();

    await fs.writeFile(file, original);
    await fs.writeFile(manifest, '{bad');

    expect(await rename('Renamed')).toMatchObject({
      ok: false,
      error: { code: 'corrupt', path: file },
    });

    expect(storage.log.filter(({ op }) => !op.startsWith('read'))).toEqual([]);
    expect([...(await fs.readFile(file))]).toEqual([...original]);
  });
});

interface Stand {
  adapter: StorageAdapter;
  root: string;
  /** Reading the file is refused; memory has no such refusal. */
  deny?: (file: string) => Promise<void>;
  cleanup: () => Promise<void>;
}

const STANDS: { name: string; create: () => Promise<Stand> }[] = [
  {
    name: 'memory',
    create: async () => ({
      adapter: new MemoryStorage(),
      root: '/work',
      cleanup: async () => undefined,
    }),
  },
  {
    name: 'tauri',
    create: async () => {
      fake.reset();

      return {
        adapter: createTauriStorage(),
        root: '/work',
        deny: async (file) => {
          fake.failOn('readTextFile', (at) => at === file);
          fake.failOn('readFile', (at) => at === file);
        },
        cleanup: async () => fake.reset(),
      };
    },
  },
  {
    name: 'node fs',
    create: async () => {
      const backend = await createDiskBackend(new NodeFsAdapter());

      return {
        adapter: backend.adapter,
        root: backend.root,
        deny: async (file) => {
          await fs.chmod(file, 0o000);
          await expect(fs.readFile(file)).rejects.toMatchObject({ code: 'EACCES' });
        },
        cleanup: backend.cleanup,
      };
    },
  },
];

describe.each(STANDS)('renameSchema on the $name adapter', ({ name: adapterName, create }) => {
  let stand: Stand;
  let storage: ScriptedStorage;
  let project: Project;
  let id: string;
  let file: string;
  let manifest: string;

  beforeEach(async () => {
    stand = await create();
    const made = unwrap(
      await createProject(stand.adapter, { root: stand.root, name: 'Chat' }, CLOCK_1),
    );
    const created = unwrap(
      await createSchema({ adapter: stand.adapter, project: made }, 'Alpha', CLOCK_1),
    );

    project = created.project;
    id = created.schema.id;
    file = stand.adapter.join(project.dir, 'schemas/alpha.json');
    manifest = stand.adapter.join(project.dir, 'project.json');
    storage = new ScriptedStorage(stand.adapter);
  });

  afterEach(() => stand.cleanup());

  const rename = (name: string) =>
    renameSchema({ adapter: storage, project }, { schemaId: id, name }, CLOCK_2);
  const namesInManifest = async () =>
    unwrap(await openProject(stand.adapter, project.dir)).manifest.schemas.map(({ name }) => name);
  const docOnDisk = async () => json(await stand.adapter.readText(file));

  const UNREADABLE: {
    what: string;
    code: 'not_found' | 'io';
    apply: () => Promise<void>;
  }[] = [
    { what: 'no file', code: 'not_found', apply: () => stand.adapter.remove(file) },
    {
      what: 'no folder',
      code: 'not_found',
      apply: () => stand.adapter.remove(stand.adapter.join(project.dir, 'schemas')),
    },
    {
      what: 'a file in place of the folder',
      code: 'not_found',
      apply: async () => {
        const folder = stand.adapter.join(project.dir, 'schemas');

        await stand.adapter.remove(folder);
        await stand.adapter.writeText(folder, 'x');
      },
    },
    {
      what: 'a folder in place of the file',
      code: 'io',
      apply: async () => {
        await stand.adapter.remove(file);
        await stand.adapter.mkdir(file);
      },
    },
  ];

  if (adapterName !== 'memory') {
    UNREADABLE.push({ what: 'a refused read', code: 'io', apply: async () => stand.deny!(file) });
  }

  it.each(UNREADABLE)('$what: $code, the same for text and bytes', async ({ code, apply }) => {
    await apply();

    expect(await codeOf(stand.adapter.readText(file))).toBe(code);
    expect(await codeOf(stand.adapter.readBytes(file))).toBe(code);
    expect(await rename('Renamed')).toEqual({
      ok: false,
      error: code === 'io' ? { code, path: file, storageCode: 'io' } : { code, path: file },
    });
    expect(storage.log.filter(({ op }) => !op.startsWith('read'))).toEqual([]);
  });

  describe('a schema file long enough to be encoded in slices', () => {
    // Surrogate pairs and two-byte characters, so that a slice border falls inside a character too
    const label = 'я😀'.repeat(Math.ceil(SLICED_ABOVE_CHARS / 3) + 1000);
    let original: Buffer;

    beforeEach(async () => {
      const text = JSON.stringify(docOf(id, label));

      expect(text.length).toBeGreaterThan(SLICED_ABOVE_CHARS);
      original = Buffer.concat([BOM, Buffer.from(text)]);
      await stand.adapter.writeBytes(file, original);
    });

    const isOriginal = async () =>
      Buffer.from(await stand.adapter.readBytes(file)).equals(original);

    it('is put back byte for byte', async () => {
      storage.failOn('writeText', { match: manifest });

      expect(await rename('Renamed')).toMatchObject({ ok: false, error: { code: 'io' } });

      expect(
        storage.log.filter(({ op }) => op.startsWith('write')).map((call) => call.path),
      ).toEqual([file, manifest, file]);
      expect(await isOriginal()).toBe(true);
    });

    it('two renames at once, the first is rolled back: the second starts from the old bytes and wins', async () => {
      storage.failOn('writeText', { match: manifest });
      let restored: Promise<boolean> | undefined;
      // The third read of the file starts the second rename: the rollback of the first one is over by then
      let reads = 0;
      const onThirdRead = (at: string) => {
        if (at === file && ++reads === 3) {
          restored = isOriginal();
        }

        return false;
      };

      storage.failOn('readText', { match: onThirdRead });
      storage.failOn('readBytes', { match: onThirdRead });

      const [first, second] = await Promise.all([rename('One'), rename('Two')]);

      expect(first).toMatchObject({ ok: false, error: { code: 'io', path: manifest } });
      unwrap(second);
      expect(await restored).toBe(true);
      expect(
        storage.log.filter(({ op }) => op.startsWith('write')).map((call) => call.path),
      ).toEqual([file, manifest, file, file, manifest]);
      expect(await docOnDisk()).toEqual({ ...docOf(id, label), name: 'Two' });
      expect(await namesInManifest()).toEqual(['Two']);
    });

    it('two renames at once, the second is rolled back: the file keeps what the first wrote', async () => {
      let writes = 0;

      storage.failOn('writeText', { match: (at) => at === manifest && ++writes === 2 });

      const [first, second] = await Promise.all([rename('One'), rename('Two')]);

      unwrap(first);
      expect(second).toMatchObject({ ok: false, error: { code: 'io', path: manifest } });
      expect(await docOnDisk()).toEqual({ ...docOf(id, label), name: 'One' });
      expect(await namesInManifest()).toEqual(['One']);
    });
  });
});
