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
const at = (iso: string) => ({ now: () => new Date(iso) });
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** Comparable form of bytes: hex for short files, length + sha-256 for long ones (a diff of 256 KiB arrays stalls the reporter). */
const hex = (b: number[] | null) => {
  if (b === null) {
    return '(no file)';
  }

  if (b.length <= 64) {
    return Buffer.from(b).toString('hex');
  }

  return `${b.length} bytes sha256 ${createHash('sha256').update(Buffer.from(b)).digest('hex')}`;
};

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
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
  b: Backend;
  inner: StorageAdapter;
  st: ScriptedStorage;
  p: Project;
  id: string;
  cPath: string;
  schemasDir: string;
  raw(path: string): Promise<number[] | null>;
  put(path: string, bytes: number[]): Promise<void>;
  baks(): Promise<string[]>;
}

const worlds: Backend[] = [];

afterEach(async () => {
  for (const b of worlds.splice(0)) {
    await b.cleanup();
  }
});

async function world(kind: 'memory' | 'disk'): Promise<W> {
  const b = await createBackend(kind);

  worlds.push(b);
  const inner = b.adapter;
  const st = new ScriptedStorage(inner);
  let p = ok(await createProject(st, { root: b.root, name: 'Proj' }, at(T0)));

  p = ok(await createSchema({ adapter: st, project: p }, 'A', at(T0))).project;
  const id = p.manifest.schemas[0]!.id;
  const schemasDir = inner.join(p.dir, 'schemas');
  const file = p.manifest.schemas[0]!.file;
  const cPath = inner.join(p.dir, file.replace(/\.json$/, '.contracts.json'));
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

  const baks = async () =>
    (await inner.list(schemasDir)).map((e) => e.name).filter((n) => n.endsWith('.bak.json'));

  return { b, inner, st, p, id, cPath, schemasDir, raw, put, baks };
}

const bakName = (w: W, n = '') =>
  w.p.manifest.schemas[0]!.file.split('/')
    .pop()!
    .replace(/\.json$/, `.contracts.${STAMP}${n}.bak.json`);
const doc = (id: string) => ({
  formatVersion: 1 as const,
  schemaId: id,
  edges: { e_9: [{ id: 'c_9', form: 'generic' as const }] },
});

describe.each(['disk', 'memory'] as const)('R1-1 copy byte for byte, %s', (kind) => {
  describe('«Start over» (setAsideContracts, FR-132)', () => {
    it.each(SAMPLES)('B1 copy equals the bytes on disk, C empty: %s', async (_n, bytes) => {
      const w = await world(kind);

      await w.put(w.cPath, bytes);
      const r = ok(await setAsideContracts({ adapter: w.st, project: w.p }, w.id, at(T1)));

      expect(r.aside).toBe(w.inner.join(w.schemasDir, bakName(w)));
      const copy = await w.raw(r.aside!);

      expect(hex(copy)).toBe(hex(bytes));
      const c = JSON.parse(new TextDecoder().decode(new Uint8Array((await w.raw(w.cPath))!)));

      expect(c).toEqual({ formatVersion: 1, schemaId: w.id, edges: {} });
      expect(await w.baks()).toEqual([bakName(w)]);
    });

    it('B2 a failed copy: error, C byte for byte the same, no copy, C never written', async () => {
      const w = await world(kind);

      await w.put(w.cPath, CP1251);
      w.st.failOn('writeBytes', { match: (p) => p.endsWith('.bak.json') });
      w.st.failOn('writeText', { match: (p) => p.endsWith('.bak.json') });
      const r = await setAsideContracts({ adapter: w.st, project: w.p }, w.id, at(T1));

      expect(r.ok).toBe(false);
      expect(await w.raw(w.cPath)).toEqual(CP1251);
      expect(await w.baks()).toEqual([]);
    });

    it('B3 a failed read of the bytes: error, nothing copied, C the same', async () => {
      const w = await world(kind);

      await w.put(w.cPath, BINARY);
      w.st.failOn('readBytes', { match: (p) => p === w.cPath });
      w.st.failOn('readText', { match: (p) => p === w.cPath });
      const r = await setAsideContracts({ adapter: w.st, project: w.p }, w.id, at(T1));

      expect(r.ok).toBe(false);
      expect(await w.raw(w.cPath)).toEqual(BINARY);
      expect(await w.baks()).toEqual([]);
    });

    it('B4 a repeated «Start over» keeps the first copy and makes a second name -2 (architecture.md:179), not an overwrite', async () => {
      const w = await world(kind);

      await w.put(w.cPath, CP1251);
      const first = ok(await setAsideContracts({ adapter: w.st, project: w.p }, w.id, at(T1)));
      const emptyC = await w.raw(w.cPath);
      const second = ok(
        await setAsideContracts({ adapter: w.st, project: first.project }, w.id, at(T1)),
      );

      expect(second.aside).toBe(w.inner.join(w.schemasDir, bakName(w, '-2')));
      expect(await w.raw(first.aside!)).toEqual(CP1251);
      expect(await w.raw(second.aside!)).toEqual(emptyC);
      expect((await w.baks()).sort()).toEqual([bakName(w), bakName(w, '-2')].sort());
    });
  });

  describe('С-21 (saveContracts with a base that is not ours)', () => {
    it.each(SAMPLES)(
      'B5 absent base, file appeared: copy equals its bytes, C from the app: %s',
      async (_n, bytes) => {
        const w = await world(kind);

        await w.put(w.cPath, bytes);
        const r = ok(
          await saveContracts(
            { adapter: w.st, project: w.p },
            { schemaId: w.id, doc: doc(w.id), base: { kind: 'absent' } },
            at(T1),
          ),
        );

        expect(r.aside).toBe(w.inner.join(w.schemasDir, bakName(w)));
        expect(hex(await w.raw(r.aside!))).toBe(hex(bytes));
        const c = JSON.parse(new TextDecoder().decode(new Uint8Array((await w.raw(w.cPath))!)));

        expect(c.edges).toEqual(doc(w.id).edges);
      },
    );

    it('B6 valid C of this schema with a BOM appeared on an absent base: copy keeps the BOM', async () => {
      const w = await world(kind);
      const bytes = [
        0xef,
        0xbb,
        0xbf,
        ...new TextEncoder().encode(
          JSON.stringify({ formatVersion: 1, schemaId: w.id, edges: {} }),
        ),
      ];

      await w.put(w.cPath, bytes);
      const r = ok(
        await saveContracts(
          { adapter: w.st, project: w.p },
          { schemaId: w.id, doc: doc(w.id), base: { kind: 'absent' } },
          at(T1),
        ),
      );

      expect(hex(await w.raw(r.aside!))).toBe(hex(bytes));
    });

    it('B7 a failed copy: error, C byte for byte the same, no copy', async () => {
      const w = await world(kind);

      await w.put(w.cPath, BOM_BROKEN);
      w.st.failOn('writeBytes', { match: (p) => p.endsWith('.bak.json') });
      w.st.failOn('writeText', { match: (p) => p.endsWith('.bak.json') });
      const r = await saveContracts(
        { adapter: w.st, project: w.p },
        { schemaId: w.id, doc: doc(w.id), base: { kind: 'absent' } },
        at(T1),
      );

      expect(r.ok).toBe(false);
      expect(await w.raw(w.cPath)).toEqual(BOM_BROKEN);
      expect(await w.baks()).toEqual([]);
    });

    it('B8 leftover of the same owner with a BOM: the copy holds the BOM (SSD-804), C replaced', async () => {
      const w = await world(kind);
      // a second schema B, deleted: its id is the owner of a leftover file put on A's place
      let p = ok(await createSchema({ adapter: w.st, project: w.p }, 'B', at(T0))).project;
      const ownerId = p.manifest.schemas[1]!.id;

      p = ok(await deleteSchema({ adapter: w.st, project: p }, ownerId, at(T0)));
      const text = JSON.stringify({ formatVersion: 1, schemaId: ownerId, edges: {} });
      const bytes = [0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)];

      await w.put(w.cPath, bytes);
      const r = ok(
        await saveContracts(
          { adapter: w.st, project: p },
          { schemaId: w.id, doc: doc(w.id), base: { kind: 'leftover', ownerId } },
          at(T1),
        ),
      );

      expect(await w.baks()).toHaveLength(1);
      expect(await w.raw(r.aside!)).toEqual(bytes);
      expect(await w.raw(w.cPath)).not.toEqual(bytes);
    });

    it('B9 regression С-09: a newer-version file with a BOM is refused, no copy, C the same', async () => {
      const w = await world(kind);
      const bytes = [
        0xef,
        0xbb,
        0xbf,
        ...new TextEncoder().encode(
          JSON.stringify({ formatVersion: 2, schemaId: w.id, edges: {} }),
        ),
      ];

      await w.put(w.cPath, bytes);
      const r = await saveContracts(
        { adapter: w.st, project: w.p },
        { schemaId: w.id, doc: doc(w.id), base: { kind: 'absent' } },
        at(T1),
      );

      expect(r.ok ? 'ok' : (r.error as { code: string }).code).toBe('newer_version');
      const s = await setAsideContracts({ adapter: w.st, project: w.p }, w.id, at(T1));

      expect(s.ok ? 'ok' : (s.error as { code: string }).code).toBe('newer_version');
      expect(await w.raw(w.cPath)).toEqual(bytes);
      expect(await w.baks()).toEqual([]);
    });
  });
});

describe('R1-1 order: the copy is written before C is touched (disk)', () => {
  it('B10 setAsideContracts and saveContracts: first write to the copy, C after it', async () => {
    const w = await world('disk');
    const ops: string[] = [];

    const targetOf = (path: unknown) => {
      if (String(path).endsWith('.bak.json')) {
        return 'BAK';
      }

      return path === w.cPath ? 'C' : 'other';
    };

    const rec = new Proxy(w.st, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv);

        if (typeof v !== 'function' || !/^(write|remove)/.test(String(prop))) {
          return v;
        }

        return (...args: unknown[]) => {
          ops.push(`${String(prop)} ${targetOf(args[0])}`);

          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    }) as unknown as StorageAdapter;

    await w.put(w.cPath, CP1251);
    ok(await setAsideContracts({ adapter: rec, project: w.p }, w.id, at(T1)));
    const touches = ops.filter((o) => / (BAK|C)$/.test(o));

    expect(touches[0]).toMatch(/ BAK$/);
    expect(touches.indexOf(touches.find((o) => / C$/.test(o))!)).toBeGreaterThan(0);
  });
});
