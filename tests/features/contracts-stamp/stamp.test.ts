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

function now() {
  return new Date(2020, 0, 2, 12);
}

const BACKUP = /\.contracts\.\d{8}T\d{6}Z\.bak\.json$/;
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
async function createWorld(
  kind: Backend,
  contract: ContractsFile | string | null,
  index: Record<string, number> = {},
) {
  const { inner, root } = await rootOf(kind);
  const storage = new ScriptedStorage(inner);
  let project: Project = unwrap(
    await createProject(storage, { root: `${root}/p`, name: 'Chat' }, { now }),
  );
  const first = unwrap(await createSchema({ adapter: storage, project }, 'Alpha', { now }));

  project = first.project;
  const alphaId = first.schema.id;
  const dir = project.dir;
  const counted = (count: number | undefined) => (count ? { contractCount: count } : {});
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

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now }));
  const contractsRelativePath = contractsFileOf(project.manifest.schemas[0]!.file);
  const contractsPath = storage.join(dir, contractsRelativePath);
  const manifest = storage.join(dir, 'project.json');
  const schemasDir = storage.join(dir, 'schemas');

  if (contract !== null) {
    await storage.writeText(
      contractsPath,
      typeof contract === 'string' ? contract : serializeContracts(contract),
    );
  }

  const raw = (path: string) => storage.inner.readText(path);
  const backups = async () =>
    (await storage.inner.list(schemasDir))
      .map((entry) => entry.name)
      .filter((name) => BACKUP.test(name))
      .sort()
      .map((name) => storage.join(schemasDir, name));
  /**
   * The stamp of C fails: the next `times` writes of project.json that come right after a write of C. A write of
   * project.json by the schema part (index) is not touched.
   */
  const failStamp = (times = 1, error?: Error) => {
    let isAfterContracts = false;

    storage.failOn('writeText', {
      match: (path) => {
        if (path === contractsPath) {
          isAfterContracts = true;

          return false;
        }

        if (path === manifest && isAfterContracts) {
          isAfterContracts = false;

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

  return {
    storage,
    project,
    alphaId,
    contractsPath,
    manifest,
    raw,
    backups,
    failStamp,
    openSession,
  };
}

function addContract(
  open: () => { store: { getState(): { dispatch(action: unknown): void } } },
  id: string,
) {
  open()
    .store.getState()
    .dispatch({ type: 'addContract', edgeId: 'e1', contract: http(id) });
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] storage: only the stamp failed after C (R1-2, crit. 1)`, () => {
    it('ST1 saveContracts, base absent, a file appeared: failure with written=true and the aside of the copy on disk', async () => {
      const world = await createWorld(kind, null);
      const appeared = serializeContracts(docOf(world.alphaId, { e2: [http('z')] }));

      await world.storage.writeText(world.contractsPath, appeared);
      const before = await world.raw(world.manifest);

      world.failStamp();
      const ours = docOf(world.alphaId, { e1: [http('n1')] });
      const result = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc: ours, base: { kind: 'absent' } },
      );
      const backups = await world.backups();

      expect(backups).toHaveLength(1);
      expect(result).toMatchObject({ ok: false, isWritten: true, aside: backups[0] });
      expect(await world.raw(backups[0]!)).toBe(appeared);
      expect(JSON.parse(await world.raw(world.contractsPath))).toEqual(ours);
      expect(await world.raw(world.manifest)).toBe(before);
    });

    it('ST2 saveContracts, base ours: written=true, aside=null, no copy', async () => {
      const world = await createWorld(kind, null);

      await world.storage.writeText(world.contractsPath, serializeContracts(docOf(world.alphaId)));
      world.failStamp();
      const result = await saveContracts(
        { adapter: world.storage, project: world.project },
        {
          schemaId: world.alphaId,
          doc: docOf(world.alphaId, {}),
          base: {
            kind: 'ours',
          },
        },
      );

      expect(result).toMatchObject({ ok: false, isWritten: true, aside: null });
      expect(await world.backups()).toEqual([]);
    });

    it('ST3 saveContracts, C itself failed after the copy: written=false, aside = the copy, C as it was', async () => {
      const world = await createWorld(kind, null);
      const appeared = serializeContracts(docOf(world.alphaId, { e2: [http('z')] }));

      await world.storage.writeText(world.contractsPath, appeared);
      world.storage.failOn('writeText', { match: (path) => path === world.contractsPath });
      const result = await saveContracts(
        { adapter: world.storage, project: world.project },
        {
          schemaId: world.alphaId,
          doc: docOf(world.alphaId, {}),
          base: {
            kind: 'absent',
          },
        },
      );
      const backups = await world.backups();

      expect(result).toMatchObject({ ok: false, isWritten: false, aside: backups[0] });
      expect(await world.raw(world.contractsPath)).toBe(appeared);
    });

    it('ST5 setAsideContracts with a file: written=true, aside = copy of the old bytes, C empty', async () => {
      const world = await createWorld(kind, 'not json');

      world.failStamp();
      const result = await setAsideContracts(
        { adapter: world.storage, project: world.project },
        world.alphaId,
      );
      const backups = await world.backups();

      expect(backups).toHaveLength(1);
      expect(result).toMatchObject({ ok: false, isWritten: true, aside: backups[0] });
      expect(await world.raw(backups[0]!)).toBe('not json');
      expect(JSON.parse(await world.raw(world.contractsPath))).toEqual({
        formatVersion: 1,
        schemaId: world.alphaId,
        edges: {},
      });
    });

    it('ST6 setAsideContracts without a file: written=true, aside=null, C empty', async () => {
      const world = await createWorld(kind, null);

      world.failStamp();
      const result = await setAsideContracts(
        { adapter: world.storage, project: world.project },
        world.alphaId,
      );

      expect(result).toMatchObject({ ok: false, isWritten: true, aside: null });
      expect(await world.backups()).toEqual([]);
      expect(JSON.parse(await world.raw(world.contractsPath)).edges).toEqual({});
    });

    it('ST7 setAsideContracts, C itself failed after the copy: written=false, aside named, C as it was', async () => {
      const world = await createWorld(kind, 'not json');

      world.storage.failOn('writeText', { match: (path) => path === world.contractsPath });
      const result = await setAsideContracts(
        { adapter: world.storage, project: world.project },
        world.alphaId,
      );
      const backups = await world.backups();

      expect(result).toMatchObject({ ok: false, isWritten: false, aside: backups[0] });
      expect(await world.raw(world.contractsPath)).toBe('not json');
    });

    it('ST8 without a failure the result has only ok and value (the success form unchanged), and project.json is stamped', async () => {
      const world = await createWorld(kind, 'not json');
      const before = await world.raw(world.manifest);
      const started = await setAsideContracts(
        { adapter: world.storage, project: world.project },
        world.alphaId,
        {
          now: () => new Date(2021, 5, 6, 7),
        },
      );

      expect(Object.keys(started).sort()).toEqual(['ok', 'value']);
      expect(await world.raw(world.manifest)).not.toBe(before);
      const saved = await saveContracts(
        { adapter: world.storage, project: world.project },
        {
          schemaId: world.alphaId,
          doc: docOf(world.alphaId, {}),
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
      const world = await createWorld(kind, null);
      const session = await world.openSession();

      await session.open().contracts.enter();
      expect(session.phase().kind).toBe('ready');
      const appeared = serializeContracts(docOf(world.alphaId, { e2: [http('z')] }));

      await world.storage.inner.writeText(world.contractsPath, appeared);
      addContract(session.open, 'n1');
      world.failStamp();
      const before = await world.raw(world.manifest);

      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeInstanceOf(ProjectOpError);
      const backups = await world.backups();

      expect(backups).toHaveLength(1);
      expect(await world.raw(backups[0]!)).toBe(appeared);
      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: backups[0],
      });
      expect(JSON.parse(await world.raw(world.contractsPath)).edges).toHaveProperty('e1');
      // the repeat
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeNull();
      expect(await world.backups()).toEqual(backups);
      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: backups[0],
      });
      expect(await world.raw(world.manifest)).not.toBe(before);
    });

    it('SE7 the stamp fails twice: the second failure makes no copy and the notice stays; the third save is clean', async () => {
      const world = await createWorld(kind, null);
      const session = await world.openSession();

      await session.open().contracts.enter();
      await world.storage.inner.writeText(
        world.contractsPath,
        serializeContracts(docOf(world.alphaId, { e2: [http('z')] })),
      );
      addContract(session.open, 'n1');
      world.failStamp(2);
      await session.open().persistence.save();
      const backups = await world.backups();

      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeInstanceOf(ProjectOpError);
      expect(await world.backups()).toEqual(backups);
      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: backups[0],
      });
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeNull();
      expect(await world.backups()).toEqual(backups);
    });

    it('SE2 the stamp error carries the folder path (kindOf): still counted as written — notice once, the repeat makes no copy', async () => {
      const world = await createWorld(kind, null);
      const session = await world.openSession();

      await session.open().contracts.enter();
      await world.storage.inner.writeText(
        world.contractsPath,
        serializeContracts(docOf(world.alphaId, { e2: [http('z')] })),
      );
      addContract(session.open, 'n1');
      world.failStamp(1, new StorageError('io', 'parent', { path: world.project.dir }));
      await session.open().persistence.save();
      const backups = await world.backups();

      expect(backups).toHaveLength(1);
      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: backups[0],
      });
      session.session.report(null);
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeNull();
      expect(await world.backups()).toEqual(backups);
      // no false second «file appeared» about our own C
      expect(session.session.getSnapshot().notice).toBeNull();
    });

    it('SE9 negative: the copy itself failed — nothing written, the base stays: the repeat copies the appeared file before writing ours', async () => {
      const world = await createWorld(kind, null);
      const session = await world.openSession();

      await session.open().contracts.enter();
      const appeared = serializeContracts(docOf(world.alphaId, { e2: [http('z')] }));

      await world.storage.inner.writeText(world.contractsPath, appeared);
      addContract(session.open, 'n1');
      world.storage.failOn('writeBytes', { match: (path) => BACKUP.test(path) });
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeInstanceOf(ProjectOpError);
      expect(await world.raw(world.contractsPath)).toBe(appeared);
      expect(session.session.getSnapshot().notice).toBeNull();
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeNull();
      const backups = await world.backups();

      expect(backups).toHaveLength(1);
      expect(await world.raw(backups[0]!)).toBe(appeared);
      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: backups[0],
      });
    });

    it('SE6 control: without a failure the same harness sees the notice and no error', async () => {
      const world = await createWorld(kind, null);
      const session = await world.openSession();

      await session.open().contracts.enter();
      await world.storage.inner.writeText(
        world.contractsPath,
        serializeContracts(docOf(world.alphaId, { e2: [http('z')] })),
      );
      addContract(session.open, 'n1');
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeNull();
      const backups = await world.backups();

      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: backups[0],
      });
    });
  });

  describe(`[${kind}] session: «Start over» (case A, crit. 2–3)`, () => {
    it('SE3 corrupt C, only the stamp failed: done by the disk — {copy}, ready and empty; a new session reads the same disk', async () => {
      const world = await createWorld(kind, 'not json');
      const session = await world.openSession();

      await session.open().contracts.enter();
      expect(session.phase()).toMatchObject({ kind: 'blocked', block: { code: 'corrupt' } });
      world.failStamp();
      const started = await session.open().contracts.startOver();
      const backups = await world.backups();

      expect(backups).toHaveLength(1);
      expect(started).toEqual({ copy: backups[0] });
      expect(await world.raw(backups[0]!)).toBe('not json');
      expect(session.phase()).toEqual({
        kind: 'ready',
        doc: { formatVersion: 1, schemaId: world.alphaId, edges: {} },
      });
      expect(JSON.parse(await world.raw(world.contractsPath))).toEqual({
        formatVersion: 1,
        schemaId: world.alphaId,
        edges: {},
      });
      // reopen: what is on the disk
      session.session.dispose();
      const again = await world.openSession();

      await again.open().contracts.enter();
      expect(again.phase()).toEqual({
        kind: 'ready',
        doc: { formatVersion: 1, schemaId: world.alphaId, edges: {} },
      });
    });

    it('SE4 «not found» and a file appeared, only the stamp failed: the С-21 notice names the copy', async () => {
      const world = await createWorld(kind, null, { e1: 1 });
      const session = await world.openSession();

      await session.open().contracts.enter();
      expect(session.phase()).toMatchObject({ kind: 'blocked', block: { code: 'missing' } });
      const appeared = serializeContracts(docOf(world.alphaId, { e2: [http('z')] }));

      await world.storage.inner.writeText(world.contractsPath, appeared);
      world.failStamp();
      const started = await session.open().contracts.startOver();
      const backups = await world.backups();

      expect(started).toEqual({ copy: backups[0] });
      expect(await world.raw(backups[0]!)).toBe(appeared);
      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: backups[0],
      });
      expect(session.phase().kind).toBe('ready');
    });

    it('SE5 negative: the empty C itself failed after the copy — null, blocked as before, C byte for byte', async () => {
      const world = await createWorld(kind, 'not json');
      const session = await world.openSession();

      await session.open().contracts.enter();
      const before = session.phase();

      world.storage.failOn('writeText', { match: (path) => path === world.contractsPath });
      expect(await session.open().contracts.startOver()).toBeNull();
      expect(session.phase()).toBe(before);
      expect(await world.raw(world.contractsPath)).toBe('not json');
      expect(session.session.getSnapshot().notice).toBeNull();
    });

    it('SE8 after a stamp-only start the first edit saves clean: no second copy, C has the edit, project.json stamped', async () => {
      const world = await createWorld(kind, 'not json');
      const session = await world.openSession();

      await session.open().contracts.enter();
      world.failStamp();
      await session.open().contracts.startOver();
      const backups = await world.backups();
      const before = await world.raw(world.manifest);

      addContract(session.open, 'n1');
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeNull();
      expect(await world.backups()).toEqual(backups);
      expect(JSON.parse(await world.raw(world.contractsPath)).edges.e1).toHaveLength(1);
      expect(await world.raw(world.manifest)).not.toBe(before);
    });
  });
}
