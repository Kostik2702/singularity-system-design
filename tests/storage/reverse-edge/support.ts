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
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import { contractsDoc, contractsSchema } from '@/editor/core/test-support';
import {
  createProject,
  createSchema,
  openProject,
  saveContracts,
  saveSchema,
} from '@/storage/projects';
import { StorageError } from '@/storage/errors';
import { createCloseGuard } from '@/app/close-guard';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';

export const T0 = '2026-01-01T00:00:00.000Z';
export const at = (iso: string) => ({ now: () => new Date(iso) });
export function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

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
  /** Runs before a write (and before `failWrite` is asked): a promise here holds the write. */
  beforeWrite: ((p: string) => Promise<void>) | null = null;
  /** The same for a read. */
  beforeRead: ((p: string) => Promise<void>) | null = null;
  readonly writes: string[] = [];
  override async writeText(p: string, text: string): Promise<void> {
    if (this.beforeWrite) {
      await this.beforeWrite(p);
    }

    if (this.failWrite?.(p)) {
      this.writes.push(`FAIL ${p}`);

      throw new StorageError('io', `io: ${p}`, { path: p });
    }

    await super.writeText(p, text);
    this.writes.push(p);

    if (this.afterWrite) {
      await this.afterWrite(p);
    }
  }
  override async readText(p: string): Promise<string> {
    if (this.beforeRead) {
      await this.beforeRead(p);
    }

    if (this.failRead?.(p)) {
      throw new StorageError('io', `io: ${p}`, { path: p });
    }

    return super.readText(p);
  }
}

const roots: string[] = [];

afterEach(async () => {
  // the retries: a write that is still under way may put a file into the folder while it is removed
  for (const r of roots.splice(0)) {
    await fs.rm(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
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
  /** One more schema, `Third` (a second way out while the first one waits). */
  third?: boolean;
  /** The storage the session gets instead of the adapter itself (a log of every operation, say). */
  wrap?: (a: Switched) => StorageAdapter;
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
  const p0 = ok(await createProject(a, { root, name: 'Proj' }, at(T0)));
  const created = ok(await createSchema({ adapter: a, project: p0 }, 'Orders', at(T0)));
  const id = created.schema.id;
  let otherId: string | null = null;

  if (o.other) {
    otherId = ok(await createSchema({ adapter: a, project: created.project }, 'Other', at(T0)))
      .schema.id;
  }

  let thirdId: string | null = null;

  if (o.third) {
    const now = ok(await openProject(a, p0.dir));

    thirdId = ok(await createSchema({ adapter: a, project: now }, 'Third', at(T0))).schema.id;
  }

  let project: Project = ok(await openProject(a, p0.dir));
  const schema = (o.schema ?? ((s) => s))(baseSchema(id));

  project = ok(await saveSchema({ adapter: a, project }, schema, at(T0)));

  if (o.doc !== null) {
    const doc = (o.doc ?? ((d) => d))(baseDoc(id));

    project = ok(
      await saveContracts(
        { adapter: a, project },
        { schemaId: id, doc, base: { kind: 'absent' } },
        at(T0),
      ),
    ).project;
  }

  const entry = project.manifest.schemas.find((e) => e.id === id)!;
  const sAbs = path.join(project.dir, entry.file);
  const cAbs = path.join(project.dir, entry.file.replace(/\.json$/, '') + '.contracts.json');
  const mAbs = path.join(project.dir, 'project.json');

  if (o.before) {
    await o.before({ sAbs, cAbs, mAbs, a });
  }

  const onLeave = vi.fn();
  // read at every decision, so a test may switch autosave in the middle of a run
  const settings = { autosave };
  const session = createProjectSession({
    storage: o.wrap?.(a) ?? a,
    initial: project,
    isAutosaveOn: () => settings.autosave,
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

  return {
    a,
    session,
    open,
    sAbs,
    cAbs,
    mAbs,
    onLeave,
    id,
    otherId,
    thirdId,
    settings,
    dir: project.dir,
  };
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
    hasHalfSavedLink: s.hasHalfSavedLink,
    hasUnsavedLink: s.hasUnsavedLink,
    hasUnsavedSchema: s.hasUnsavedSchema,
    hasUnsavedContracts: s.hasUnsavedContracts,
  };
};

export const half = (w: World) => w.open().store.getState().hasHalfSavedLink;
export const reverse = (w: World, id = 'in') =>
  expect(w.open().store.getState().dispatch({ type: 'reverseEdge', id })).toEqual({ ok: true });
/** Fails the first write of project.json that follows the write of the C file (the stamp of C). */
export const failStampOnce = (w: World) => {
  let armed = false;
  let done = false;

  w.a.afterWrite = (p) => {
    if (p === w.cAbs && !done) {
      armed = true;
    }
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

// SSD-801: a save that is held or fails at a named point, and the ways out of the open schema.

/**
 * The writes of a reversal in order: `C` the contracts file, `C-stamp` `project.json` after it, `S` the schema
 * file, `S-stamp` `project.json` after that. A failure at a point means that the points before it are on disk.
 */
export type Point = 'C' | 'C-stamp' | 'S' | 'S-stamp';

export interface Held {
  /** The write has come to the point and waits there. */
  reached: Promise<void>;
  release(): void;
}

/** Holds and failures of the writes by point, and the log of the writes that were done. */
export function diskOf(w: World) {
  let last: 'C' | 'S' | null = null;
  const holds: { point: Point; reach: () => void; gate: Promise<void> }[] = [];
  const failing = new Set<Point>();
  const written: string[] = [];
  let current: Point | null = null;
  const pointOf = (p: string): Point | null => {
    if (p === w.cAbs) {
      return 'C';
    }

    if (p === w.sAbs) {
      return 'S';
    }

    if (p === w.mAbs && last !== null) {
      return `${last}-stamp`;
    }

    return null;
  };

  w.a.beforeWrite = async (p) => {
    const point = pointOf(p);
    const at = holds.findIndex((h) => h.point === point);

    if (at >= 0) {
      const [held] = holds.splice(at, 1);

      held!.reach();
      await held!.gate;
    }

    current = point;
  };

  w.a.failWrite = () => current !== null && failing.has(current);
  w.a.afterWrite = (p) => {
    const point = pointOf(p);

    if (point === 'C' || point === 'S') {
      last = point;
    }

    written.push(point ?? path.basename(p));
  };

  return {
    written,
    failing,
    hold(point: Point): Held {
      let reach = () => {};
      let release = () => {};
      const reached = new Promise<void>((resolve) => (reach = resolve));
      const gate = new Promise<void>((resolve) => (release = resolve));

      holds.push({ point, reach, gate });

      return { reached, release };
    },
  };
}

// kept from before any `vi.useFakeTimers()`: the files are real, so waiting for them takes real time
const realTimeout = globalThis.setTimeout;

export const realTick = (ms = 1) => new Promise<void>((resolve) => realTimeout(resolve, ms));

/** `until` that leaves a fake clock alone (`vi.waitFor` would move it). */
export async function untilReal(fn: () => void | Promise<void>, tries = 2000): Promise<void> {
  for (let i = 1; ; i += 1) {
    try {
      await fn();

      return;
    } catch (error) {
      if (i >= tries) {
        throw error;
      }

      await realTick();
    }
  }
}

/** Real time enough for the reads and writes that are not held to come to their end. */
export async function calm(): Promise<void> {
  for (let i = 0; i < 25; i += 1) {
    await realTick();
  }
}

export const WAYS = ['leave', 'select', 'create'] as const;
export type Way = (typeof WAYS)[number];
export const NEW_NAME = 'New one';

/** Takes one of the three ways out: to the projects, to the other schema, to a new schema. */
export const go = (w: World, way: Way): void => {
  if (way === 'leave') {
    w.session.leave();
  } else if (way === 'select') {
    w.session.select(w.otherId!);
  } else {
    void w.session.create(NEW_NAME);
  }
};

/** How many times the way out was done, by what it leaves behind. */
export const timesDone = (w: World, way: Way): number => {
  if (way === 'leave') {
    return w.onLeave.mock.calls.length;
  }

  const { schemas } = w.session.getSnapshot().project.manifest;

  if (way === 'select') {
    return w.open().schemaId === w.otherId ? 1 : 0;
  }

  const made = schemas.filter((e) => e.name === NEW_NAME);

  return made.some((e) => e.id === w.open().schemaId) ? made.length : 0;
};

/** Counts the questions about leaving that were opened (a changed question is not a new one). */
export function countQuestions(w: World) {
  let open = leaveQ(w) !== null;
  const seen = { asked: 0 };

  w.session.subscribe(() => {
    const now = leaveQ(w) !== null;

    if (now && !open) {
      seen.asked += 1;
    }

    open = now;
  });

  return seen;
}

/** The window asks to close; the guard of the app over the real unsaved work of the session. */
export function closeWindow(w: World) {
  const guard = createCloseGuard({
    getWork: () => w.session.unsavedWork,
    isAutosaveOn: () => w.settings.autosave,
  });
  const event = { preventDefault: vi.fn() };
  const run = { decided: false };
  const kinds: string[] = [];

  guard.subscribe(() => {
    const s = guard.getState();
    const kind = s.open && !s.isBusy ? (s.kind ?? 'unsaved') : null;

    if (kind !== null && kinds.at(-1) !== kind) {
      kinds.push(kind);
    }
  });
  const done = guard.onCloseRequest(event).then(() => {
    run.decided = true;
  });

  return {
    guard,
    done,
    /** The questions asked, in order; the same one again is not repeated. */
    kinds,
    decided: () => run.decided,
    closed: () => run.decided && event.preventDefault.mock.calls.length === 0,
  };
}
