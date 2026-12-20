// SSD-733 (452-T7a): the shared world of the reversal tests on the REAL disk. The production wiring:
// createProjectSession over the Node adapter (tests/storage/node-fs-adapter.ts), files in a fresh temp folder.
// Oracles of the tests come from architecture.md 3.2.5 п. 5, 3.2.6 С-23…С-27, 3.5 and requirements.md FR-99,
// FR-138; never from the code under test. Direction oracle (hand-computed from FR-138): reversing edge `in`
// (orders -> billing) gives S: in.from.node === 'billing'; C: edges.in[0].direction === 'backward'. A pair agrees
// when both or neither flipped.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, vi } from 'vitest';
import { contractsDoc, contractsSchema } from '../../../src/editor/core/test-support';
import type { ContractsFile, SchemaFile } from '../../../src/model';
import {
  createProject,
  createSchema,
  openProject,
  saveContracts,
  saveSchema,
} from '../../../src/storage/projects';
import type { Project } from '../../../src/storage/projects';
import { StorageError } from '../../../src/storage/errors';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { NodeFsAdapter } from '../node-fs-adapter';

export const T0 = '2026-01-01T00:00:00.000Z';
export const at = (iso: string) => ({ now: () => new Date(iso) });
export function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}
export const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** Bounded wait for a condition (no fixed sleep). */
export const until = (fn: () => void | Promise<void>, timeout = 5000) =>
  vi.waitFor(fn, { timeout, interval: 5 });

/** The Node adapter with switches: a failing write or read, a hook after a good write, a log of writes. */
export class Switched extends NodeFsAdapter {
  failWrite: ((p: string) => boolean) | null = null;
  failRead: ((p: string) => boolean) | null = null;
  afterWrite: ((p: string) => void | Promise<void>) | null = null;
  readonly writes: string[] = [];
  override async writeText(p: string, text: string): Promise<void> {
    if (this.failWrite?.(p)) {
      this.writes.push(`FAIL ${p}`);
      throw new StorageError('io', `io: ${p}`, { path: p });
    }
    await super.writeText(p, text);
    this.writes.push(p);
    if (this.afterWrite) await this.afterWrite(p);
  }
  override async readText(p: string): Promise<string> {
    if (this.failRead?.(p)) throw new StorageError('io', `io: ${p}`, { path: p });
    return super.readText(p);
  }
}

const roots: string[] = [];
afterEach(async () => {
  for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
});

/** contractsSchema() reuses the id `pay` for a node and an edge, which loadSchema refuses: rename the edge. */
const ren = (k: string) => (k === 'pay' ? 'e_pay' : k);
export function baseSchema(id: string): SchemaFile {
  const raw = contractsSchema();
  return {
    ...raw,
    id,
    name: 'Orders',
    edges: raw.edges.map((e) => ({ ...e, id: ren(e.id) })),
    layout: {
      ...raw.layout,
      edges: Object.fromEntries(Object.entries(raw.layout.edges).map(([k, v]) => [ren(k), v])),
    },
  };
}
export function baseDoc(id: string): ContractsFile {
  const raw = contractsDoc();
  return {
    ...raw,
    schemaId: id,
    edges: Object.fromEntries(Object.entries(raw.edges).map(([k, v]) => [ren(k), v])),
  };
}

export interface WorldOptions {
  autosave?: boolean;
  /** Enter the contracts view (phase `ready`) before the test; else the phase stays `unloaded`. */
  enter?: boolean;
  /** A second schema in the project (for the switch of schema). */
  other?: boolean;
  schema?: (s: SchemaFile) => SchemaFile;
  /** The contracts document; null — no C file at all. */
  doc?: ((d: ContractsFile) => ContractsFile) | null;
  /** Runs on the files before the session starts (external damage of C, say). */
  before?: (p: { sAbs: string; cAbs: string; mAbs: string; a: Switched }) => Promise<void>;
}

export async function world(o: WorldOptions = {}) {
  const { autosave = false, enter = true } = o;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd733-'));
  roots.push(root);
  const a = new Switched();
  const p0 = ok(await createProject(a, root, 'Proj', at(T0)));
  const created = ok(await createSchema(a, p0, 'Orders', at(T0)));
  const id = created.schema.id;
  let otherId: string | null = null;
  if (o.other) otherId = ok(await createSchema(a, created.project, 'Other', at(T0))).schema.id;
  let project: Project = ok(await openProject(a, p0.dir));
  const schema = (o.schema ?? ((s) => s))(baseSchema(id));
  project = ok(await saveSchema(a, project, schema, at(T0)));
  if (o.doc !== null) {
    const doc = (o.doc ?? ((d) => d))(baseDoc(id));
    project = ok(await saveContracts(a, project, id, doc, { kind: 'absent' }, at(T0))).project;
  }
  const entry = project.manifest.schemas.find((e) => e.id === id)!;
  const sAbs = path.join(project.dir, entry.file);
  const cAbs = path.join(project.dir, entry.file.replace(/\.json$/, '') + '.contracts.json');
  const mAbs = path.join(project.dir, 'project.json');
  if (o.before) await o.before({ sAbs, cAbs, mAbs, a });
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage: a,
    initial: project,
    getAutosave: () => autosave,
    onLeave,
  });
  session.start();
  await settle();
  await until(() => expect(!!session.getSnapshot().session).toBe(true));
  const open = () => session.getSnapshot().session!;
  if (open().schemaId !== id) {
    session.select(id);
    await until(() => expect(open().schemaId).toBe(id));
  }
  if (enter) {
    await open().contracts.enter();
    expect(open().store.getState().contracts.kind).toBe('ready');
  }
  a.writes.length = 0;
  return { a, session, open, sAbs, cAbs, mAbs, onLeave, id, otherId, dir: project.dir };
}
export type World = Awaited<ReturnType<typeof world>>;

export async function direction(w: World) {
  const s = JSON.parse(await fs.readFile(w.sAbs, 'utf8')) as SchemaFile;
  const c = JSON.parse(await fs.readFile(w.cAbs, 'utf8')) as ContractsFile;
  const from = s.edges.find((e) => e.id === 'in')!.from.node;
  const dir = (c.edges.in![0] as { direction: string }).direction;
  return { from, dir, agree: (from === 'orders') === (dir === 'forward') };
}
export const bytes = async (w: World) => ({
  s: await fs.readFile(w.sAbs, 'utf8'),
  c: await fs.readFile(w.cAbs, 'utf8'),
});
export const flags = (w: World) => {
  const s = w.open().store.getState();
  return {
    linkedHalfSaved: s.linkedHalfSaved,
    linkedUnsaved: s.linkedUnsaved,
    schemaDirty: s.schemaDirty,
    contractsDirty: s.contractsDirty,
  };
};
export const half = (w: World) => w.open().store.getState().linkedHalfSaved;
export const reverse = (w: World, id = 'in') =>
  expect(w.open().store.getState().dispatch({ type: 'reverseEdge', id })).toEqual({ ok: true });
/** Fails the first write of project.json that follows the write of the C file (the stamp of C). */
export const failStampOnce = (w: World) => {
  let armed = false;
  let done = false;
  w.a.afterWrite = (p) => {
    if (p === w.cAbs && !done) armed = true;
  };
  w.a.failWrite = (p) => {
    if (p === w.mAbs && armed && !done) {
      done = true;
      return true;
    }
    return false;
  };
};
export const rel = (w: World, list: string[]) =>
  list.map((p) =>
    p
      .replace(w.dir + '/', '')
      .replace(/schemas\/[^/]*\.contracts\.json/, 'C')
      .replace(/schemas\/[^/]*\.json/, 'S'),
  );
export const snap = async (w: World) => ({
  ...flags(w),
  isDirty: w.open().store.getState().isDirty,
  status: w.open().persistence.status,
  lastError: w.open().persistence.lastError?.message ?? null,
  writes: rel(w, w.a.writes),
  disk: await direction(w),
});
export const leaveQ = (w: World) => w.session.getSnapshot().leaveQuestion;
