// SSD-601 (tester, T-full), check of SSD-597 / the owner's decision 2026-12-19: a repeat after a failed write of C
// (written: false, the copy made) does not make a second copy of the same content but reuses the one made; the С-21
// notice with the copy path comes when the write finally passes. Boundaries: C changed between the attempts, the copy
// deleted / damaged / unreadable between the attempts (new copy, the old one not overwritten), a copy of another
// schema with the same bytes, «Start over» with the same failure, and no carry-over after a passed write. On
// MemoryStorage and on the real file system (NodeFsAdapter in a temp folder). Oracles: the criteria and the bytes
// read past the product (storage.inner).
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

// every copy, with or without the -N suffix of a clash
const BAK = /\.bak\.json$/;
const at = (min: number) => () => new Date(2020, 0, 2, 12, min);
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

  const root = await fs.mkdtemp(nodePath.join(os.tmpdir(), 'ssd601-'));

  temps.push(root);

  return { inner: new NodeFsAdapter(), root };
}

async function world(kind: Backend, c: ContractsFile | string | null) {
  const { inner, root } = await rootOf(kind);
  const storage = new ScriptedStorage(inner);
  let project: Project = unwrap(
    await createProject(storage, { root: `${root}/p`, name: 'Chat' }, { now: at(0) }),
  );
  const first = unwrap(await createSchema({ adapter: storage, project }, 'Alpha', { now: at(0) }));

  project = first.project;
  const alphaId = first.schema.id;
  const schema: SchemaFile = blankSchema({
    id: alphaId,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    layout: { nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }, edges: { e1: { waypoints: [] } } },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: at(0) }));
  const cPath = storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file));
  const schemasDir = storage.join(project.dir, 'schemas');

  if (c !== null) {
    await storage.inner.writeText(cPath, typeof c === 'string' ? c : serializeContracts(c));
  }

  const raw = (path: string) => storage.inner.readText(path);
  const baks = async () =>
    (await storage.inner.list(schemasDir))
      .map((e) => e.name)
      .filter((n) => BAK.test(n))
      .sort()
      .map((n) => storage.join(schemasDir, n));
  const failC = (times = 1) => storage.failOn('writeText', { match: (p) => p === cPath, times });
  const openSession = async () => {
    const session = createProjectSession({
      storage,
      initial: project,
      isAutosaveOn: () => false,
      onLeave: vi.fn(),
    });

    session.start();
    await settleAll();

    for (let i = 0; i < 400 && session.getSnapshot().session === null; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const open = () => session.getSnapshot().session!;

    return { session, open, phase: () => open().store.getState().contracts };
  };

  return { storage, project, alphaId, cPath, schemasDir, raw, baks, failC, openSession };
}

const addContract = (
  open: () => { store: { getState(): { dispatch(a: unknown): void } } },
  id: string,
) =>
  open()
    .store.getState()
    .dispatch({ type: 'addContract', edgeId: 'e1', contract: http(id) });

const APPEARED = (id: string) => serializeContracts(docOf(id, { e1: [http('z')] }));

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] storage: reuseAside (crit. 1–2)`, () => {
    it('RU1 probe 1→2: C fails after the copy, the repeat with that aside passes — one copy, the result names it', async () => {
      const w = await world(kind, null);
      const appeared = APPEARED(w.alphaId);

      await w.storage.inner.writeText(w.cPath, appeared);
      w.failC();
      const doc = docOf(w.alphaId, { e1: [http('n1')] });
      const a1 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );

      expect(a1).toMatchObject({ ok: false, isWritten: false });
      const copies = await w.baks();

      expect(copies).toHaveLength(1);
      const aside = (a1 as { aside: string | null }).aside;

      expect(aside).toBe(copies[0]);
      const a2 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(2),
          reuseAside: aside,
        },
      );

      expect(a2.ok).toBe(true);
      expect(await w.baks()).toEqual(copies);
      expect((a2 as { value: { aside: string | null } }).value.aside).toBe(copies[0]);
      expect(await w.raw(copies[0]!)).toBe(appeared);
      expect(JSON.parse(await w.raw(w.cPath)).edges.e1[0].id).toBe('n1');
    });

    it('RU1b fail, fail, pass: still one copy', async () => {
      const w = await world(kind, null);

      await w.storage.inner.writeText(w.cPath, APPEARED(w.alphaId));
      const doc = docOf(w.alphaId, { e1: [http('n1')] });
      let reuse: string | null = null;

      for (const min of [1, 2]) {
        w.failC();
        const r = await saveContracts(
          { adapter: w.storage, project: w.project },
          { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
          {
            now: at(min),
            reuseAside: reuse,
          },
        );

        expect(r).toMatchObject({ ok: false, isWritten: false });
        reuse = (r as { aside: string | null }).aside;
      }

      const r3 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(3),
          reuseAside: reuse,
        },
      );

      expect(r3.ok).toBe(true);
      expect(await w.baks()).toEqual([reuse]);
    });

    it('RU2 boundary: C changed by one byte (same length) between the attempts — a new copy of the new bytes, the first copy intact', async () => {
      const w = await world(kind, null);
      const v1 = APPEARED(w.alphaId);
      const v2 = v1.replace('"z"', '"y"');

      expect(v2.length).toBe(v1.length);
      expect(v2).not.toBe(v1);
      await w.storage.inner.writeText(w.cPath, v1);
      w.failC();
      const doc = docOf(w.alphaId, { e1: [http('n1')] });
      const a1 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (a1 as { aside: string }).aside;

      await w.storage.inner.writeText(w.cPath, v2);
      const a2 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(1),
          reuseAside: first,
        },
      );

      expect(a2.ok).toBe(true);
      const copies = await w.baks();

      expect(copies).toHaveLength(2);
      const second = (a2 as { value: { aside: string } }).value.aside;

      expect(second).not.toBe(first);
      expect(copies).toContain(second);
      expect(await w.raw(first)).toBe(v1);
      expect(await w.raw(second)).toBe(v2);
    });

    it('RU2b boundary: C grew by one byte between the attempts — a new copy', async () => {
      const w = await world(kind, null);
      const v1 = APPEARED(w.alphaId);

      await w.storage.inner.writeText(w.cPath, v1);
      w.failC();
      const doc = docOf(w.alphaId, { e1: [http('n1')] });
      const a1 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (a1 as { aside: string }).aside;

      await w.storage.inner.writeText(w.cPath, `${v1} `);
      const a2 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(2),
          reuseAside: first,
        },
      );

      expect((a2 as { value: { aside: string } }).value.aside).not.toBe(first);
      expect(await w.baks()).toHaveLength(2);
      expect(await w.raw(first)).toBe(v1);
    });

    it('RU3 the copy was deleted between the attempts — a new copy that holds C, the write passes', async () => {
      const w = await world(kind, null);
      const v1 = APPEARED(w.alphaId);

      await w.storage.inner.writeText(w.cPath, v1);
      w.failC();
      const doc = docOf(w.alphaId, { e1: [http('n1')] });
      const a1 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (a1 as { aside: string }).aside;

      await w.storage.inner.remove(first);
      expect(await w.baks()).toEqual([]);
      const a2 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(2),
          reuseAside: first,
        },
      );

      expect(a2.ok).toBe(true);
      const copies = await w.baks();

      expect(copies).toHaveLength(1);
      expect((a2 as { value: { aside: string } }).value.aside).toBe(copies[0]);
      expect(await w.raw(copies[0]!)).toBe(v1);
    });

    it('RU4 the copy was damaged between the attempts — a new copy; the damaged one is not overwritten', async () => {
      const w = await world(kind, null);
      const v1 = APPEARED(w.alphaId);

      await w.storage.inner.writeText(w.cPath, v1);
      w.failC();
      const doc = docOf(w.alphaId, { e1: [http('n1')] });
      // the same clock: the new copy has to take the -2 name, not the damaged one's
      const a1 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (a1 as { aside: string }).aside;

      await w.storage.inner.writeText(first, 'damaged');
      const a2 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(1),
          reuseAside: first,
        },
      );
      const second = (a2 as { value: { aside: string } }).value.aside;

      expect(second).not.toBe(first);
      expect(await w.baks()).toHaveLength(2);
      expect(await w.raw(first)).toBe('damaged');
      expect(await w.raw(second)).toBe(v1);
    });

    it('RU5 the copy cannot be read between the attempts — a new copy, the old one untouched', async () => {
      const w = await world(kind, null);
      const v1 = APPEARED(w.alphaId);

      await w.storage.inner.writeText(w.cPath, v1);
      w.failC();
      const doc = docOf(w.alphaId, { e1: [http('n1')] });
      const a1 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (a1 as { aside: string }).aside;

      w.storage.failOn('readBytes', { match: (p) => p === first });
      const a2 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(1),
          reuseAside: first,
        },
      );

      expect(a2.ok).toBe(true);
      const second = (a2 as { value: { aside: string } }).value.aside;

      expect(second).not.toBe(first);
      expect(await w.baks()).toHaveLength(2);
      expect(await w.raw(first)).toBe(v1);
      expect(await w.raw(second)).toBe(v1);
    });

    it('RU7 «Start over» fails at the empty C twice, then passes — one copy, the result names it', async () => {
      const w = await world(kind, 'not json');
      let reuse: string | null = null;

      for (const min of [1, 2]) {
        w.failC();
        const r = await setAsideContracts({ adapter: w.storage, project: w.project }, w.alphaId, {
          now: at(min),
          reuseAside: reuse,
        });

        expect(r).toMatchObject({ ok: false, isWritten: false });
        reuse = (r as { aside: string | null }).aside;
        expect(await w.raw(w.cPath)).toBe('not json');
      }

      const r3 = await setAsideContracts({ adapter: w.storage, project: w.project }, w.alphaId, {
        now: at(3),
        reuseAside: reuse,
      });

      expect(r3.ok).toBe(true);
      expect(await w.baks()).toEqual([reuse]);
      expect((r3 as { value: { aside: string | null } }).value.aside).toBe(reuse);
      expect(await w.raw(reuse!)).toBe('not json');
    });

    it('RU9 regression: without reuseAside every conflicting write copies as before (two copies of the same bytes)', async () => {
      const w = await world(kind, null);
      const v1 = APPEARED(w.alphaId);

      await w.storage.inner.writeText(w.cPath, v1);
      w.failC();
      const doc = docOf(w.alphaId, { e1: [http('n1')] });

      await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const a2 = await saveContracts(
        { adapter: w.storage, project: w.project },
        { schemaId: w.alphaId, doc, base: { kind: 'absent' } },
        { now: at(2) },
      );

      expect(a2.ok).toBe(true);
      expect(await w.baks()).toHaveLength(2);
    });
  });

  describe(`[${kind}] session: the repeat reuses the copy (crit. 1, 3)`, () => {
    it('RS1 a C appeared, the write of C fails after the copy: no notice yet; the repeat saves — one copy, С-21 names it', async () => {
      const w = await world(kind, null);
      const s = await w.openSession();

      await s.open().contracts.enter();
      expect(s.phase().kind).toBe('ready');
      const appeared = APPEARED(w.alphaId);

      await w.storage.inner.writeText(w.cPath, appeared);
      addContract(s.open, 'n1');
      w.failC();
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeInstanceOf(ProjectOpError);
      const copies = await w.baks();

      expect(copies).toHaveLength(1);
      expect(await w.raw(w.cPath)).toBe(appeared);
      expect(s.session.getSnapshot().notice).toBeNull();
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeNull();
      expect(await w.baks()).toEqual(copies);
      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copies[0] });
      expect(await w.raw(copies[0]!)).toBe(appeared);
    });

    it('RS2 boundary: C changed between the attempts — a second copy, С-21 names the new one, the first intact', async () => {
      const w = await world(kind, null);
      const s = await w.openSession();

      await s.open().contracts.enter();
      const v1 = APPEARED(w.alphaId);

      await w.storage.inner.writeText(w.cPath, v1);
      addContract(s.open, 'n1');
      w.failC();
      await s.open().persistence.save();
      const [first] = await w.baks();
      const v2 = v1.replace('"z"', '"y"');

      await w.storage.inner.writeText(w.cPath, v2);
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeNull();
      const copies = await w.baks();

      expect(copies).toHaveLength(2);
      const second = copies.find((p) => p !== first)!;

      expect(await w.raw(first!)).toBe(v1);
      expect(await w.raw(second)).toBe(v2);
      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: second });
    });

    it('RS3 «Start over» with the same failure twice, then passes — one copy, {copy} names it', async () => {
      const w = await world(kind, 'not json');
      const s = await w.openSession();

      await s.open().contracts.enter();
      expect(s.phase().kind).toBe('blocked');
      w.failC(2);
      expect(await s.open().contracts.startOver()).toBeNull();
      expect(await s.open().contracts.startOver()).toBeNull();
      const copies = await w.baks();

      expect(copies).toHaveLength(1);
      expect(await s.open().contracts.startOver()).toEqual({ copy: copies[0] });
      expect(await w.baks()).toEqual(copies);
      expect(s.phase().kind).toBe('ready');
      expect(await w.raw(copies[0]!)).toBe('not json');
    });

    it('RS4 no carry-over: after a passed «Start over» the same damaged bytes again get a copy of their own', async () => {
      const w = await world(kind, 'not json');
      const s = await w.openSession();

      await s.open().contracts.enter();
      w.failC();
      expect(await s.open().contracts.startOver()).toBeNull();
      const [first] = await w.baks();

      expect(await s.open().contracts.startOver()).toEqual({ copy: first });
      // the file is damaged again, with the very same bytes, after the passed write
      await w.storage.inner.writeText(w.cPath, 'not json');
      await s.open().contracts.leave();
      await s.open().contracts.enter();
      expect(s.phase().kind).toBe('blocked');
      const again = await s.open().contracts.startOver();
      const copies = await w.baks();

      expect(copies).toHaveLength(2);
      expect(again).toEqual({ copy: copies.find((p) => p !== first) });
    });

    it('RS5 control: without any failure the save copies the appeared file once and names it', async () => {
      const w = await world(kind, null);
      const s = await w.openSession();

      await s.open().contracts.enter();
      await w.storage.inner.writeText(w.cPath, APPEARED(w.alphaId));
      addContract(s.open, 'n1');
      await s.open().persistence.save();
      expect(s.open().persistence.lastError).toBeNull();
      const copies = await w.baks();

      expect(copies).toHaveLength(1);
      expect(s.session.getSnapshot().notice).toEqual({ kind: 'contractsAside', path: copies[0] });
    });
  });
}
