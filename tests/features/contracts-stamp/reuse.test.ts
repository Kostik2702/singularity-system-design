// A retry after a failed write must reuse the copy already made instead of making a second one with the same
// content. Checked in memory and on the real file system, reading bytes past the product.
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
const BACKUP = /\.bak\.json$/;

function at(min: number) {
  return () => new Date(2020, 0, 2, 12, min);
}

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

async function createWorld(kind: Backend, contracts: ContractsFile | string | null) {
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
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );
  const schemasDir = storage.join(project.dir, 'schemas');

  if (contracts !== null) {
    await storage.inner.writeText(
      contractsPath,
      typeof contracts === 'string' ? contracts : serializeContracts(contracts),
    );
  }

  const raw = (path: string) => storage.inner.readText(path);
  const backups = async () =>
    (await storage.inner.list(schemasDir))
      .map((entry) => entry.name)
      .filter((name) => BACKUP.test(name))
      .sort()
      .map((name) => storage.join(schemasDir, name));
  const failContracts = (times = 1) =>
    storage.failOn('writeText', { match: (path) => path === contractsPath, times });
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

  return {
    storage,
    project,
    alphaId,
    contractsPath,
    schemasDir,
    raw,
    backups,
    failContracts,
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

function appearedText(id: string) {
  return serializeContracts(docOf(id, { e1: [http('z')] }));
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] storage: reuseAside (crit. 1–2)`, () => {
    it('RU1 probe 1→2: C fails after the copy, the repeat with that aside passes — one copy, the result names it', async () => {
      const world = await createWorld(kind, null);
      const appeared = appearedText(world.alphaId);

      await world.storage.inner.writeText(world.contractsPath, appeared);
      world.failContracts();
      const doc = docOf(world.alphaId, { e1: [http('n1')] });
      const firstSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );

      expect(firstSave).toMatchObject({ ok: false, isWritten: false });
      const copies = await world.backups();

      expect(copies).toHaveLength(1);
      const aside = (firstSave as { aside: string | null }).aside;

      expect(aside).toBe(copies[0]);
      const secondSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(2),
          reuseAside: aside,
        },
      );

      expect(secondSave.ok).toBe(true);
      expect(await world.backups()).toEqual(copies);
      expect((secondSave as { value: { aside: string | null } }).value.aside).toBe(copies[0]);
      expect(await world.raw(copies[0]!)).toBe(appeared);
      expect(JSON.parse(await world.raw(world.contractsPath)).edges.e1[0].id).toBe('n1');
    });

    it('RU1b fail, fail, pass: still one copy', async () => {
      const world = await createWorld(kind, null);

      await world.storage.inner.writeText(world.contractsPath, appearedText(world.alphaId));
      const doc = docOf(world.alphaId, { e1: [http('n1')] });
      let reuse: string | null = null;

      for (const min of [1, 2]) {
        world.failContracts();
        const result = await saveContracts(
          { adapter: world.storage, project: world.project },
          { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
          {
            now: at(min),
            reuseAside: reuse,
          },
        );

        expect(result).toMatchObject({ ok: false, isWritten: false });
        reuse = (result as { aside: string | null }).aside;
      }

      const asideResult = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(3),
          reuseAside: reuse,
        },
      );

      expect(asideResult.ok).toBe(true);
      expect(await world.backups()).toEqual([reuse]);
    });

    it('RU2 boundary: C changed by one byte (same length) between the attempts — a new copy of the new bytes, the first copy intact', async () => {
      const world = await createWorld(kind, null);
      const originalText = appearedText(world.alphaId);
      const changedText = originalText.replace('"z"', '"y"');

      expect(changedText.length).toBe(originalText.length);
      expect(changedText).not.toBe(originalText);
      await world.storage.inner.writeText(world.contractsPath, originalText);
      world.failContracts();
      const doc = docOf(world.alphaId, { e1: [http('n1')] });
      const firstSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (firstSave as { aside: string }).aside;

      await world.storage.inner.writeText(world.contractsPath, changedText);
      const secondSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(1),
          reuseAside: first,
        },
      );

      expect(secondSave.ok).toBe(true);
      const copies = await world.backups();

      expect(copies).toHaveLength(2);
      const second = (secondSave as { value: { aside: string } }).value.aside;

      expect(second).not.toBe(first);
      expect(copies).toContain(second);
      expect(await world.raw(first)).toBe(originalText);
      expect(await world.raw(second)).toBe(changedText);
    });

    it('RU2b boundary: C grew by one byte between the attempts — a new copy', async () => {
      const world = await createWorld(kind, null);
      const originalText = appearedText(world.alphaId);

      await world.storage.inner.writeText(world.contractsPath, originalText);
      world.failContracts();
      const doc = docOf(world.alphaId, { e1: [http('n1')] });
      const firstSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (firstSave as { aside: string }).aside;

      await world.storage.inner.writeText(world.contractsPath, `${originalText} `);
      const secondSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(2),
          reuseAside: first,
        },
      );

      expect((secondSave as { value: { aside: string } }).value.aside).not.toBe(first);
      expect(await world.backups()).toHaveLength(2);
      expect(await world.raw(first)).toBe(originalText);
    });

    it('RU3 the copy was deleted between the attempts — a new copy that holds C, the write passes', async () => {
      const world = await createWorld(kind, null);
      const originalText = appearedText(world.alphaId);

      await world.storage.inner.writeText(world.contractsPath, originalText);
      world.failContracts();
      const doc = docOf(world.alphaId, { e1: [http('n1')] });
      const firstSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (firstSave as { aside: string }).aside;

      await world.storage.inner.remove(first);
      expect(await world.backups()).toEqual([]);
      const secondSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(2),
          reuseAside: first,
        },
      );

      expect(secondSave.ok).toBe(true);
      const copies = await world.backups();

      expect(copies).toHaveLength(1);
      expect((secondSave as { value: { aside: string } }).value.aside).toBe(copies[0]);
      expect(await world.raw(copies[0]!)).toBe(originalText);
    });

    it('RU4 the copy was damaged between the attempts — a new copy; the damaged one is not overwritten', async () => {
      const world = await createWorld(kind, null);
      const originalText = appearedText(world.alphaId);

      await world.storage.inner.writeText(world.contractsPath, originalText);
      world.failContracts();
      const doc = docOf(world.alphaId, { e1: [http('n1')] });
      // the same clock: the new copy has to take the -2 name, not the damaged one's
      const firstSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (firstSave as { aside: string }).aside;

      await world.storage.inner.writeText(first, 'damaged');
      const secondSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(1),
          reuseAside: first,
        },
      );
      const second = (secondSave as { value: { aside: string } }).value.aside;

      expect(second).not.toBe(first);
      expect(await world.backups()).toHaveLength(2);
      expect(await world.raw(first)).toBe('damaged');
      expect(await world.raw(second)).toBe(originalText);
    });

    it('RU5 the copy cannot be read between the attempts — a new copy, the old one untouched', async () => {
      const world = await createWorld(kind, null);
      const originalText = appearedText(world.alphaId);

      await world.storage.inner.writeText(world.contractsPath, originalText);
      world.failContracts();
      const doc = docOf(world.alphaId, { e1: [http('n1')] });
      const firstSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const first = (firstSave as { aside: string }).aside;

      world.storage.failOn('readBytes', { match: (path) => path === first });
      const secondSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        {
          now: at(1),
          reuseAside: first,
        },
      );

      expect(secondSave.ok).toBe(true);
      const second = (secondSave as { value: { aside: string } }).value.aside;

      expect(second).not.toBe(first);
      expect(await world.backups()).toHaveLength(2);
      expect(await world.raw(first)).toBe(originalText);
      expect(await world.raw(second)).toBe(originalText);
    });

    it('RU7 «Start over» fails at the empty C twice, then passes — one copy, the result names it', async () => {
      const world = await createWorld(kind, 'not json');
      let reuse: string | null = null;

      for (const min of [1, 2]) {
        world.failContracts();
        const result = await setAsideContracts(
          { adapter: world.storage, project: world.project },
          world.alphaId,
          {
            now: at(min),
            reuseAside: reuse,
          },
        );

        expect(result).toMatchObject({ ok: false, isWritten: false });
        reuse = (result as { aside: string | null }).aside;
        expect(await world.raw(world.contractsPath)).toBe('not json');
      }

      const asideResult = await setAsideContracts(
        { adapter: world.storage, project: world.project },
        world.alphaId,
        {
          now: at(3),
          reuseAside: reuse,
        },
      );

      expect(asideResult.ok).toBe(true);
      expect(await world.backups()).toEqual([reuse]);
      expect((asideResult as { value: { aside: string | null } }).value.aside).toBe(reuse);
      expect(await world.raw(reuse!)).toBe('not json');
    });

    it('RU9 regression: without reuseAside every conflicting write copies as before (two copies of the same bytes)', async () => {
      const world = await createWorld(kind, null);
      const originalText = appearedText(world.alphaId);

      await world.storage.inner.writeText(world.contractsPath, originalText);
      world.failContracts();
      const doc = docOf(world.alphaId, { e1: [http('n1')] });

      await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        { now: at(1) },
      );
      const secondSave = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.alphaId, doc, base: { kind: 'absent' } },
        { now: at(2) },
      );

      expect(secondSave.ok).toBe(true);
      expect(await world.backups()).toHaveLength(2);
    });
  });

  describe(`[${kind}] session: the repeat reuses the copy (crit. 1, 3)`, () => {
    it('RS1 a C appeared, the write of C fails after the copy: no notice yet; the repeat saves — one copy, С-21 names it', async () => {
      const world = await createWorld(kind, null);
      const session = await world.openSession();

      await session.open().contracts.enter();
      expect(session.phase().kind).toBe('ready');
      const appeared = appearedText(world.alphaId);

      await world.storage.inner.writeText(world.contractsPath, appeared);
      addContract(session.open, 'n1');
      world.failContracts();
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeInstanceOf(ProjectOpError);
      const copies = await world.backups();

      expect(copies).toHaveLength(1);
      expect(await world.raw(world.contractsPath)).toBe(appeared);
      expect(session.session.getSnapshot().notice).toBeNull();
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeNull();
      expect(await world.backups()).toEqual(copies);
      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: copies[0],
      });
      expect(await world.raw(copies[0]!)).toBe(appeared);
    });

    it('RS2 boundary: C changed between the attempts — a second copy, С-21 names the new one, the first intact', async () => {
      const world = await createWorld(kind, null);
      const session = await world.openSession();

      await session.open().contracts.enter();
      const originalText = appearedText(world.alphaId);

      await world.storage.inner.writeText(world.contractsPath, originalText);
      addContract(session.open, 'n1');
      world.failContracts();
      await session.open().persistence.save();
      const [first] = await world.backups();
      const changedText = originalText.replace('"z"', '"y"');

      await world.storage.inner.writeText(world.contractsPath, changedText);
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeNull();
      const copies = await world.backups();

      expect(copies).toHaveLength(2);
      const second = copies.find((copy) => copy !== first)!;

      expect(await world.raw(first!)).toBe(originalText);
      expect(await world.raw(second)).toBe(changedText);
      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: second,
      });
    });

    it('RS3 «Start over» with the same failure twice, then passes — one copy, {copy} names it', async () => {
      const world = await createWorld(kind, 'not json');
      const session = await world.openSession();

      await session.open().contracts.enter();
      expect(session.phase().kind).toBe('blocked');
      world.failContracts(2);
      expect(await session.open().contracts.startOver()).toBeNull();
      expect(await session.open().contracts.startOver()).toBeNull();
      const copies = await world.backups();

      expect(copies).toHaveLength(1);
      expect(await session.open().contracts.startOver()).toEqual({ copy: copies[0] });
      expect(await world.backups()).toEqual(copies);
      expect(session.phase().kind).toBe('ready');
      expect(await world.raw(copies[0]!)).toBe('not json');
    });

    it('RS4 no carry-over: after a passed «Start over» the same damaged bytes again get a copy of their own', async () => {
      const world = await createWorld(kind, 'not json');
      const session = await world.openSession();

      await session.open().contracts.enter();
      world.failContracts();
      expect(await session.open().contracts.startOver()).toBeNull();
      const [first] = await world.backups();

      expect(await session.open().contracts.startOver()).toEqual({ copy: first });
      // the file is damaged again, with the very same bytes, after the passed write
      await world.storage.inner.writeText(world.contractsPath, 'not json');
      await session.open().contracts.leave();
      await session.open().contracts.enter();
      expect(session.phase().kind).toBe('blocked');
      const again = await session.open().contracts.startOver();
      const copies = await world.backups();

      expect(copies).toHaveLength(2);
      expect(again).toEqual({ copy: copies.find((copy) => copy !== first) });
    });

    it('RS5 control: without any failure the save copies the appeared file once and names it', async () => {
      const world = await createWorld(kind, null);
      const session = await world.openSession();

      await session.open().contracts.enter();
      await world.storage.inner.writeText(world.contractsPath, appearedText(world.alphaId));
      addContract(session.open, 'n1');
      await session.open().persistence.save();
      expect(session.open().persistence.lastError).toBeNull();
      const copies = await world.backups();

      expect(copies).toHaveLength(1);
      expect(session.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: copies[0],
      });
    });
  });
}
