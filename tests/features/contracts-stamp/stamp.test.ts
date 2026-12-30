// SSD-592 (tester, T-full), check of SSD-579 / review-epic R1-2: the write of C went through and only the stamp in
// project.json failed. Storage results (written, aside), the session (С-21 notice with the copy path at the write and
// at «Start over», kept on repeat, no second copy), «Start over» by the disk (C empty + copy → ready, reopen reads the
// disk), and the "only the stamp" boundary against "C itself failed" — on MemoryStorage and on the real file system
// (NodeFsAdapter in a temp folder). Oracles: the criteria of SSD-579 and the bytes read past the product.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveContracts,
  saveSchema,
  setAsideContracts,
} from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { ProjectOpError } from '@/features/editor/screen/errors';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { docOf, http, settleAll } from '@tests/editor/session-contracts/support';

const NOW = () => new Date(2020, 0, 2, 12);
const BAK = /\.contracts\.\d{8}T\d{6}Z\.bak\.json$/;
const temps: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();

  for (const dir of temps.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

type Backend = 'memory' | 'disk';

async function rootOf(kind: Backend): Promise<{ inner: StorageAdapter; root: string }> {
  if (kind === 'memory') {
    return { inner: new MemoryStorage(), root: '' };
  }

  const root = await fs.mkdtemp(nodePath.join(os.tmpdir(), 'ssd592-'));

  temps.push(root);

  return { inner: new NodeFsAdapter(), root };
}

/** A project with schema Alpha (edges e1, e2; `index` = contractCount), C as given, a session over ScriptedStorage. */
async function world(
  kind: Backend,
  c: ContractsFile | string | null,
  index: Record<string, number> = {},
) {
  const { inner, root } = await rootOf(kind);
  const storage = new ScriptedStorage(inner);
  let project: Project = unwrap(
    await createProject(storage, { root: `${root}/p`, name: 'Chat' }, { now: NOW }),
  );
  const first = unwrap(await createSchema({ adapter: storage, project }, 'Alpha', { now: NOW }));

  project = first.project;
  const alphaId = first.schema.id;
  const dir = project.dir;
  const counted = (n: number | undefined) => (n ? { contractCount: n } : {});
  const schema: SchemaFile = blankSchema({
    id: alphaId,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, ...counted(index.e1) },
      { id: 'e2', type: 'http', from: { node: 'b' }, to: { node: 'a' }, ...counted(index.e2) },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] } },
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: NOW }));
  const cRel = contractsFileOf(project.manifest.schemas[0]!.file);
  const cPath = storage.join(dir, cRel);
  const manifest = storage.join(dir, 'project.json');
  const schemasDir = storage.join(dir, 'schemas');

  if (c !== null) {
    await storage.writeText(cPath, typeof c === 'string' ? c : serializeContracts(c));
  }

  const raw = (path: string) => storage.inner.readText(path);
  const baks = async () =>
    (await storage.inner.list(schemasDir))
      .map((e) => e.name)
      .filter((n) => BAK.test(n))
      .sort()
      .map((n) => storage.join(schemasDir, n));
  /**
   * The stamp of C fails: the next `times` writes of project.json that come right after a write of C. A write of
   * project.json by the schema part (index) is not touched.
   */
  const failStamp = (times = 1, error?: Error) => {
    let afterC = false;

    storage.failOn('writeText', {
      match: (path) => {
        if (path === cPath) {
          afterC = true;

          return false;
        }

        if (path === manifest && afterC) {
          afterC = false;

          return true;
        }

        return false;
      },
      times,
      error,
    });
  };

  const openSession = async (from: Project = project) => {
    const session = createProjectSession({
      storage,
      initial: from,
      isAutosaveOn: () => false,
      onLeave: vi.fn(),
    });

    session.start();
    await settleAll();

    // the real file system opens the first schema later than the memory one
    for (let i = 0; i < 400 && session.getSnapshot().session === null; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const open = () => session.getSnapshot().session!;

    return { session, open, phase: () => open().store.getState().contracts };
  };

  return { storage, project, alphaId, cPath, manifest, raw, baks, failStamp, openSession };
}

const addContract = (
  open: () => { store: { getState(): { dispatch(a: unknown): void } } },
  id: string,
) =>
  open()
    .store.getState()
    .dispatch({ type: 'addContract', edgeId: 'e1', contract: http(id) });

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] storage: only the stamp failed after C (R1-2, crit. 1)`, () => {
    it('ST1 saveContracts, base absent, a file appeared: failure with written=true and the aside of the copy on disk', async () => {
      const w = await world(kind, null);
      const appeared = serializeContracts(docOf(w.alphaId, { e2: [http('z')] }));

      await w.storage.writeText(w.cPath, appeared);
      const before = await w.raw(w.manifest);

      w.failStamp();
      const ours = docOf(w.alphaId, { e1: [http('n1')] });
      const result = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc: ours, base: { kind: 'absent' } },
      );
      const baks = await w.baks();

      expect(baks).toHaveLength(1);
      expect(result).toMatchObject({ ok: false, isWritten: true, aside: baks[0] });
      expect(await w.raw(baks[0]!)).toBe(appeared);
      expect(JSON.parse(await w.raw(w.cPath))).toEqual(ours);
      expect(await w.raw(w.manifest)).toBe(before);
    });

    it('ST2 saveContracts, base ours: written=true, aside=null, no copy', async () => {
      const w = await world(kind, null);

      await w.storage.writeText(w.cPath, serializeContracts(docOf(w.alphaId)));
      w.failStamp();
      const result = await saveContracts(
        { adapter: w.storage, project: w.project },
        {
          schemaId: w.alphaId,
          doc: docOf(w.alphaId, {}),
          base: {
            kind: 'ours',
          },
        },
      );

      expect(result).toMatchObject({ ok: false, isWritten: true, aside: null });
      expect(await w.baks()).toEqual([]);
    });

    it('ST3 saveContracts, C itself failed after the copy: written=false, aside = the copy, C as it was', async () => {
      const w = await world(kind, null);
      const appeared = serializeContracts(docOf(w.alphaId, { e2: [http('z')] }));

      await w.storage.writeText(w.cPath, appeared);
      w.storage.failOn('writeText', { match: (p) => p === w.cPath });
      const result = await saveContracts(
        { adapter: w.storage, project: w.project },
        {
          schemaId: w.alphaId,
          doc: docOf(w.alphaId, {}),
          base: {
            kind: 'absent',
          },
        },
      );
      const baks = await w.baks();

      expect(result).toMatchObject({ ok: false, isWritten: false, aside: baks[0] });
      expect(await w.raw(w.cPath)).toBe(appeared);
    });

    it('ST5 setAsideContracts with a file: written=true, aside = copy of the old bytes, C empty', async () => {
      const w = await world(kind, 'not json');

      w.failStamp();
      const result = await setAsideContracts({ adapter: w.storage, project: w.project }, w.alphaId);
      const baks = await w.baks();

      expect(baks).toHaveLength(1);
      expect(result).toMatchObject({ ok: false, isWritten: true, aside: baks[0] });
      expect(await w.raw(baks[0]!)).toBe('not json');
      expect(JSON.parse(await w.raw(w.cPath))).toEqual({
        formatVersion: 1,
        schemaId: w.alphaId,
        edges: {},
      });
    });

    it('ST6 setAsideContracts without a file: written=true, aside=null, C empty', async () => {
      const w = await world(kind, null);

      w.failStamp();
      const result = await setAsideContracts({ adapter: w.storage, project: w.project }, w.alphaId);

      expect(result).toMatchObject({ ok: false, isWritten: true, aside: null });
      expect(await w.baks()).toEqual([]);
      expect(JSON.parse(await w.raw(w.cPath)).edges).toEqual({});
    });

    it('ST7 setAsideContracts, C itself failed after the copy: written=false, aside named, C as it was', async () => {
      const w = await world(kind, 'not json');

      w.storage.failOn('writeText', { match: (p) => p === w.cPath });
      const result = await setAsideContracts({ adapter: w.storage, project: w.project }, w.alphaId);
      const baks = await w.baks();

      expect(result).toMatchObject({ ok: false, isWritten: false, aside: baks[0] });
      expect(await w.raw(w.cPath)).toBe('not json');
    });

    it('ST8 without a failure the result has only ok and value (the success form unchanged), and project.json is stamped', async () => {
      const w = await world(kind, 'not json');
      const before = await w.raw(w.manifest);
      const started = await setAsideContracts(
        { adapter: w.storage, project: w.project },
        w.alphaId,
        {
          now: () => new Date(2021, 5, 6, 7),
        },
      );

      expect(Object.keys(started).sort()).toEqual(['ok', 'value']);
      expect(await w.raw(w.manifest)).not.toBe(before);
      const saved = await saveContracts(
        { adapter: w.storage, project: w.project },
        {
          schemaId: w.alphaId,
          doc: docOf(w.alphaId, {}),
          base: {
            kind: 'ours',
          },
        },
      );

      expect(Object.keys(saved).sort()).toEqual(['ok', 'value']);
    });
  });

  describe(`[${kind}] session: the write (case B, crit. 1–2)`, () => {
    it('SE1 a file appeared, only the stamp failed: the С-21 notice names the copy at once; the repeat keeps it, no second copy, stamps', async () => {
      const w = await world(kind, null);
      const s = await w.openSession();

      await s.open().contracts.enter();
      expect(s.phase().kind).toBe('ready');
      const appeared = serializeContracts(docOf(w.alphaId, { e2: [http('z')] }));

      await w.storage.inner.writeText(w.cPath, appeared);
      addContract(s.open, 'n1');
      w.failStamp();
      const before = await w.raw(w.manifest);

      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeInstanceOf(ProjectOpError);
      const baks = await w.baks();

      expect(baks).toHaveLength(1);
      expect(await w.raw(baks[0]!)).toBe(appeared);
      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: baks[0] });
      expect(JSON.parse(await w.raw(w.cPath)).edges).toHaveProperty('e1');
      // the repeat
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeNull();
      expect(await w.baks()).toEqual(baks);
      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: baks[0] });
      expect(await w.raw(w.manifest)).not.toBe(before);
    });

    it('SE7 the stamp fails twice: the second failure makes no copy and the notice stays; the third save is clean', async () => {
      const w = await world(kind, null);
      const s = await w.openSession();

      await s.open().contracts.enter();
      await w.storage.inner.writeText(
        w.cPath,
        serializeContracts(docOf(w.alphaId, { e2: [http('z')] })),
      );
      addContract(s.open, 'n1');
      w.failStamp(2);
      await s.open().persistence.save();
      const baks = await w.baks();

      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeInstanceOf(ProjectOpError);
      expect(await w.baks()).toEqual(baks);
      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: baks[0] });
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeNull();
      expect(await w.baks()).toEqual(baks);
    });

    it('SE2 the stamp error carries the folder path (kindOf): still counted as written — notice once, the repeat makes no copy', async () => {
      const w = await world(kind, null);
      const s = await w.openSession();

      await s.open().contracts.enter();
      await w.storage.inner.writeText(
        w.cPath,
        serializeContracts(docOf(w.alphaId, { e2: [http('z')] })),
      );
      addContract(s.open, 'n1');
      w.failStamp(1, new StorageError('io', 'parent', { path: w.project.dir }));
      await s.open().persistence.save();
      const baks = await w.baks();

      expect(baks).toHaveLength(1);
      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: baks[0] });
      s.session.report(null);
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeNull();
      expect(await w.baks()).toEqual(baks);
      // no false second «file appeared» about our own C
      expect(s.session.getSnapshot().notice).toBeNull();
    });

    it('SE9 negative: the copy itself failed — nothing written, the base stays: the repeat copies the appeared file before writing ours', async () => {
      const w = await world(kind, null);
      const s = await w.openSession();

      await s.open().contracts.enter();
      const appeared = serializeContracts(docOf(w.alphaId, { e2: [http('z')] }));

      await w.storage.inner.writeText(w.cPath, appeared);
      addContract(s.open, 'n1');
      w.storage.failOn('writeBytes', { match: (p) => BAK.test(p) });
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeInstanceOf(ProjectOpError);
      expect(await w.raw(w.cPath)).toBe(appeared);
      expect(s.session.getSnapshot().notice).toBeNull();
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeNull();
      const baks = await w.baks();

      expect(baks).toHaveLength(1);
      expect(await w.raw(baks[0]!)).toBe(appeared);
      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: baks[0] });
    });

    it('SE6 control: without a failure the same harness sees the notice and no error', async () => {
      const w = await world(kind, null);
      const s = await w.openSession();

      await s.open().contracts.enter();
      await w.storage.inner.writeText(
        w.cPath,
        serializeContracts(docOf(w.alphaId, { e2: [http('z')] })),
      );
      addContract(s.open, 'n1');
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeNull();
      const baks = await w.baks();

      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: baks[0] });
    });
  });

  describe(`[${kind}] session: «Start over» (case A, crit. 2–3)`, () => {
    it('SE3 corrupt C, only the stamp failed: done by the disk — {copy}, ready and empty; a new session reads the same disk', async () => {
      const w = await world(kind, 'not json');
      const s = await w.openSession();

      await s.open().contracts.enter();
      expect(s.phase()).toMatchObject({ kind: 'blocked', block: { code: 'corrupt' } });
      w.failStamp();
      const started = await s.open().contracts.startOver();
      const baks = await w.baks();

      expect(baks).toHaveLength(1);
      expect(started).toEqual({ copy: baks[0] });
      expect(await w.raw(baks[0]!)).toBe('not json');
      expect(s.phase()).toEqual({
        kind: 'ready',
        doc: { formatVersion: 1, schemaId: w.alphaId, edges: {} },
      });
      expect(JSON.parse(await w.raw(w.cPath))).toEqual({
        formatVersion: 1,
        schemaId: w.alphaId,
        edges: {},
      });
      // reopen: what is on the disk
      s.session.dispose();
      const again = await w.openSession();

      await again.open().contracts.enter();
      expect(again.phase()).toEqual({
        kind: 'ready',
        doc: { formatVersion: 1, schemaId: w.alphaId, edges: {} },
      });
    });

    it('SE4 «not found» and a file appeared, only the stamp failed: the С-21 notice names the copy', async () => {
      const w = await world(kind, null, { e1: 1 });
      const s = await w.openSession();

      await s.open().contracts.enter();
      expect(s.phase()).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
      const appeared = serializeContracts(docOf(w.alphaId, { e2: [http('z')] }));

      await w.storage.inner.writeText(w.cPath, appeared);
      w.failStamp();
      const started = await s.open().contracts.startOver();
      const baks = await w.baks();

      expect(started).toEqual({ copy: baks[0] });
      expect(await w.raw(baks[0]!)).toBe(appeared);
      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: baks[0] });
      expect(s.phase().kind).toBe('ready');
    });

    it('SE5 negative: the empty C itself failed after the copy — null, blocked as before, C byte for byte', async () => {
      const w = await world(kind, 'not json');
      const s = await w.openSession();

      await s.open().contracts.enter();
      const before = s.phase();

      w.storage.failOn('writeText', { match: (p) => p === w.cPath });
      expect(await s.open().contracts.startOver()).toBeNull();
      expect(s.phase()).toBe(before);
      expect(await w.raw(w.cPath)).toBe('not json');
      expect(s.session.getSnapshot().notice).toBeNull();
    });

    it('SE8 after a stamp-only start the first edit saves clean: no second copy, C has the edit, project.json stamped', async () => {
      const w = await world(kind, 'not json');
      const s = await w.openSession();

      await s.open().contracts.enter();
      w.failStamp();
      await s.open().contracts.startOver();
      const baks = await w.baks();
      const before = await w.raw(w.manifest);

      addContract(s.open, 'n1');
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeNull();
      expect(await w.baks()).toEqual(baks);
      expect(JSON.parse(await w.raw(w.cPath)).edges.e1).toHaveLength(1);
      expect(await w.raw(w.manifest)).not.toBe(before);
    });
  });
}
