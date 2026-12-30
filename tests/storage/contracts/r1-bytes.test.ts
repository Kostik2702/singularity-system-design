// @vitest-environment node
// SSD-584 (tester, T-full), check of SSD-577 / review-epic R1-1: the copy of «Start over» (FR-132, requirements.md:1469
// crit. 7) and the copy of С-21 (requirements.md:1471) are the file's bytes, byte for byte, on a real file system
// (tests/storage/node-fs-adapter.ts) and in memory. Oracles: hand-written byte arrays read back past the product
// (node:fs on disk, the raw node in memory); never the code under test.
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import {
  createProject,
  createSchema,
  deleteSchema,
  saveContracts,
  setAsideContracts,
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';
// hand-computed from T1 by 3.2.2 / К-18: <base>.contracts.<YYYYMMDDTHHmmssZ>[-n].bak.json
const STAMP = '20261218T102030Z';

function at(iso: string) {
  return { now: () => new Date(iso) };
}

function ascii(text: string) {
  return [...text].map((character) => character.charCodeAt(0));
}

/** Comparable form of bytes: hex for short files, length + sha-256 for long ones (a diff of 256 KiB arrays stalls the reporter). */
function hex(bytes: number[] | null) {
  if (bytes === null) {
    return '(no file)';
  }

  if (bytes.length <= 64) {
    return Buffer.from(bytes).toString('hex');
  }

  return `${bytes.length} bytes sha256 ${createHash('sha256').update(Buffer.from(bytes)).digest('hex')}`;
}

function ok<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

// «Привет» in cp1251, written by hand from the code page: П=CF р=F0 и=E8 в=E2 е=E5 т=F2
const CP1251 = [
  ...ascii('{"formatVersion": 1, "edges": "'),
  0xcf,
  0xf0,
  0xe8,
  0xe2,
  0xe5,
  0xf2,
  ...ascii('"}'),
];
const BOM_BROKEN = [0xef, 0xbb, 0xbf, ...ascii('{ broken')];
const BINARY = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0xc3, 0x28, 0x00, 0x80, 0xfe,
];
// Notepad «Unicode»: UTF-16LE with its BOM, `{}`
const UTF16LE = [0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00];
const PLAIN = ascii('{"formatVersion": 1, "edges": [oops');
// a large file of every byte value (boundary on size; not a multiple of any chunk)
const LARGE = Array.from({ length: 256 * 1024 + 7 }, (_, i) => (i * 31 + 7) % 256);

const SAMPLES: [string, number[]][] = [
  ['cp1251', CP1251],
  ['UTF-8 with a BOM, not JSON', BOM_BROKEN],
  ['binary with NUL and invalid UTF-8', BINARY],
  ['UTF-16LE with a BOM', UTF16LE],
  ['empty file (0 bytes)', []],
  ['plain UTF-8 (control: equal on the base too)', PLAIN],
  ['large file, every byte value', LARGE],
];

interface W {
  backend: Backend;
  inner: StorageAdapter;
  storage: ScriptedStorage;
  project: Project;
  id: string;
  contractsPath: string;
  schemasDir: string;
  raw(path: string): Promise<number[] | null>;
  put(path: string, bytes: number[]): Promise<void>;
  backups(): Promise<string[]>;
}

const worlds: Backend[] = [];

afterEach(async () => {
  for (const backend of worlds.splice(0)) {
    await backend.cleanup();
  }
});

async function createWorld(kind: 'memory' | 'disk'): Promise<W> {
  const backend = await createBackend(kind);

  worlds.push(backend);
  const inner = backend.adapter;
  const storage = new ScriptedStorage(inner);
  let project = ok(await createProject(storage, { root: backend.root, name: 'Proj' }, at(T0)));

  project = ok(await createSchema({ adapter: storage, project }, 'A', at(T0))).project;
  const id = project.manifest.schemas[0]!.id;
  const schemasDir = inner.join(project.dir, 'schemas');
  const file = project.manifest.schemas[0]!.file;
  const contractsPath = inner.join(project.dir, file.replace(/\.json$/, '.contracts.json'));
  // reading and placing past the product: node:fs on disk; on memory, the adapter's writeBytes and its raw node
  const raw = async (path: string): Promise<number[] | null> => {
    if (kind === 'disk') {
      try {
        return [...(await fs.readFile(path))];
      } catch {
        return null;
      }
    }

    const node = (inner as unknown as { nodes: Map<string, { bytes?: Uint8Array }> }).nodes.get(
      path,
    );

    return node?.bytes === undefined ? null : [...node.bytes];
  };

  const put = async (path: string, bytes: number[]) => {
    if (kind === 'disk') {
      await fs.writeFile(path, Buffer.from(bytes));
    } else {
      await inner.writeBytes(path, new Uint8Array(bytes));
    }
  };

  const backups = async () =>
    (await inner.list(schemasDir))
      .map((entry) => entry.name)
      .filter((name) => name.endsWith('.bak.json'));

  return { backend, inner, storage, project, id, contractsPath, schemasDir, raw, put, backups };
}

function backupName(world: W, suffix = '') {
  return world.project.manifest.schemas[0]!.file.split('/')
    .pop()!
    .replace(/\.json$/, `.contracts.${STAMP}${suffix}.bak.json`);
}

function doc(id: string) {
  return {
    formatVersion: 1 as const,
    schemaId: id,
    edges: { e_9: [{ id: 'c_9', form: 'generic' as const }] },
  };
}

describe.each(['disk', 'memory'] as const)('R1-1 copy byte for byte, %s', (kind) => {
  describe('«Start over» (setAsideContracts, FR-132)', () => {
    it.each(SAMPLES)('B1 copy equals the bytes on disk, C empty: %s', async (_, bytes) => {
      const world = await createWorld(kind);

      await world.put(world.contractsPath, bytes);
      const setAside = ok(
        await setAsideContracts(
          { adapter: world.storage, project: world.project },
          world.id,
          at(T1),
        ),
      );

      expect(setAside.aside).toBe(world.inner.join(world.schemasDir, backupName(world)));
      const copy = await world.raw(setAside.aside!);

      expect(hex(copy)).toBe(hex(bytes));
      const contractsFile = JSON.parse(
        new TextDecoder().decode(new Uint8Array((await world.raw(world.contractsPath))!)),
      );

      expect(contractsFile).toEqual({ formatVersion: 1, schemaId: world.id, edges: {} });
      expect(await world.backups()).toEqual([backupName(world)]);
    });

    it('B2 a failed copy: error, C byte for byte the same, no copy, C never written', async () => {
      const world = await createWorld(kind);

      await world.put(world.contractsPath, CP1251);
      world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
      world.storage.failOn('writeText', { match: (path) => path.endsWith('.bak.json') });
      const result = await setAsideContracts(
        { adapter: world.storage, project: world.project },
        world.id,
        at(T1),
      );

      expect(result.ok).toBe(false);
      expect(await world.raw(world.contractsPath)).toEqual(CP1251);
      expect(await world.backups()).toEqual([]);
    });

    it('B3 a failed read of the bytes: error, nothing copied, C the same', async () => {
      const world = await createWorld(kind);

      await world.put(world.contractsPath, BINARY);
      world.storage.failOn('readBytes', { match: (path) => path === world.contractsPath });
      world.storage.failOn('readText', { match: (path) => path === world.contractsPath });
      const result = await setAsideContracts(
        { adapter: world.storage, project: world.project },
        world.id,
        at(T1),
      );

      expect(result.ok).toBe(false);
      expect(await world.raw(world.contractsPath)).toEqual(BINARY);
      expect(await world.backups()).toEqual([]);
    });

    it('B4 a repeated «Start over» keeps the first copy and makes a second name -2 (architecture.md:179), not an overwrite', async () => {
      const world = await createWorld(kind);

      await world.put(world.contractsPath, CP1251);
      const first = ok(
        await setAsideContracts(
          { adapter: world.storage, project: world.project },
          world.id,
          at(T1),
        ),
      );
      const emptyContracts = await world.raw(world.contractsPath);
      const second = ok(
        await setAsideContracts(
          { adapter: world.storage, project: first.project },
          world.id,
          at(T1),
        ),
      );

      expect(second.aside).toBe(world.inner.join(world.schemasDir, backupName(world, '-2')));
      expect(await world.raw(first.aside!)).toEqual(CP1251);
      expect(await world.raw(second.aside!)).toEqual(emptyContracts);
      expect((await world.backups()).sort()).toEqual(
        [backupName(world), backupName(world, '-2')].sort(),
      );
    });
  });

  describe('С-21 (saveContracts with a base that is not ours)', () => {
    it.each(SAMPLES)(
      'B5 absent base, file appeared: copy equals its bytes, C from the app: %s',
      async (_, bytes) => {
        const world = await createWorld(kind);

        await world.put(world.contractsPath, bytes);
        const written = ok(
          await saveContracts(
            { adapter: world.storage, project: world.project },
            { schemaId: world.id, doc: doc(world.id), base: { kind: 'absent' } },
            at(T1),
          ),
        );

        expect(written.aside).toBe(world.inner.join(world.schemasDir, backupName(world)));
        expect(hex(await world.raw(written.aside!))).toBe(hex(bytes));
        const contractsFile = JSON.parse(
          new TextDecoder().decode(new Uint8Array((await world.raw(world.contractsPath))!)),
        );

        expect(contractsFile.edges).toEqual(doc(world.id).edges);
      },
    );

    it('B6 valid C of this schema with a BOM appeared on an absent base: copy keeps the BOM', async () => {
      const world = await createWorld(kind);
      const bytes = [
        0xef,
        0xbb,
        0xbf,
        ...new TextEncoder().encode(
          JSON.stringify({ formatVersion: 1, schemaId: world.id, edges: {} }),
        ),
      ];

      await world.put(world.contractsPath, bytes);
      const written = ok(
        await saveContracts(
          { adapter: world.storage, project: world.project },
          { schemaId: world.id, doc: doc(world.id), base: { kind: 'absent' } },
          at(T1),
        ),
      );

      expect(hex(await world.raw(written.aside!))).toBe(hex(bytes));
    });

    it('B7 a failed copy: error, C byte for byte the same, no copy', async () => {
      const world = await createWorld(kind);

      await world.put(world.contractsPath, BOM_BROKEN);
      world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
      world.storage.failOn('writeText', { match: (path) => path.endsWith('.bak.json') });
      const result = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.id, doc: doc(world.id), base: { kind: 'absent' } },
        at(T1),
      );

      expect(result.ok).toBe(false);
      expect(await world.raw(world.contractsPath)).toEqual(BOM_BROKEN);
      expect(await world.backups()).toEqual([]);
    });

    it('B8 leftover of the same owner with a BOM: the copy holds the BOM (SSD-804), C replaced', async () => {
      const world = await createWorld(kind);
      // a second schema B, deleted: its id is the owner of a leftover file put on A's place
      let project = ok(
        await createSchema({ adapter: world.storage, project: world.project }, 'B', at(T0)),
      ).project;
      const ownerId = project.manifest.schemas[1]!.id;

      project = ok(await deleteSchema({ adapter: world.storage, project }, ownerId, at(T0)));
      const text = JSON.stringify({ formatVersion: 1, schemaId: ownerId, edges: {} });
      const bytes = [0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)];

      await world.put(world.contractsPath, bytes);
      const written = ok(
        await saveContracts(
          { adapter: world.storage, project },
          { schemaId: world.id, doc: doc(world.id), base: { kind: 'leftover', ownerId } },
          at(T1),
        ),
      );

      expect(await world.backups()).toHaveLength(1);
      expect(await world.raw(written.aside!)).toEqual(bytes);
      expect(await world.raw(world.contractsPath)).not.toEqual(bytes);
    });

    it('B9 regression С-09: a newer-version file with a BOM is refused, no copy, C the same', async () => {
      const world = await createWorld(kind);
      const bytes = [
        0xef,
        0xbb,
        0xbf,
        ...new TextEncoder().encode(
          JSON.stringify({ formatVersion: 2, schemaId: world.id, edges: {} }),
        ),
      ];

      await world.put(world.contractsPath, bytes);
      const result = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.id, doc: doc(world.id), base: { kind: 'absent' } },
        at(T1),
      );

      expect(result.ok ? 'ok' : (result.error as { code: string }).code).toBe('newer_version');
      const outcome = await setAsideContracts(
        { adapter: world.storage, project: world.project },
        world.id,
        at(T1),
      );

      expect(outcome.ok ? 'ok' : (outcome.error as { code: string }).code).toBe('newer_version');
      expect(await world.raw(world.contractsPath)).toEqual(bytes);
      expect(await world.backups()).toEqual([]);
    });
  });
});

describe('R1-1 order: the copy is written before C is touched (disk)', () => {
  it('B10 setAsideContracts and saveContracts: first write to the copy, C after it', async () => {
    const world = await createWorld('disk');
    const ops: string[] = [];

    const targetOf = (path: unknown) => {
      if (String(path).endsWith('.bak.json')) {
        return 'BAK';
      }

      return path === world.contractsPath ? 'C' : 'other';
    };

    const recorder = new Proxy(world.storage, {
      get(target, property, recv) {
        const value = Reflect.get(target, property, recv);

        if (typeof value !== 'function' || !/^(write|remove)/.test(String(property))) {
          return value;
        }

        return (...args: unknown[]) => {
          ops.push(`${String(property)} ${targetOf(args[0])}`);

          return (value as (...args: unknown[]) => unknown).apply(target, args);
        };
      },
    }) as unknown as StorageAdapter;

    await world.put(world.contractsPath, CP1251);
    ok(await setAsideContracts({ adapter: recorder, project: world.project }, world.id, at(T1)));
    const touches = ops.filter((op) => / (BAK|C)$/.test(op));

    expect(touches[0]).toMatch(/ BAK$/);
    expect(touches.indexOf(touches.find((touch) => / C$/.test(touch))!)).toBeGreaterThan(0);
  });
});
