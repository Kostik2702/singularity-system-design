// World of the reversal tests: createProjectSession over the Node adapter in a temp folder. Reversing `in` (orders ->
// billing) starts it at billing, contract 'backward'; a pair agrees when both or neither flipped.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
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
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { nextTask } from '@/storage/testing/tasks';
import { unwrap } from '@/storage/testing/results';

/** Bounded wait for a condition (no fixed sleep). */
export function until(check: () => void | Promise<void>, timeout = 5000) {
  return vi.waitFor(check, { timeout, interval: 5 });
}

/** The Node adapter with switches: a failing write or read, a hook after a good write, a log of writes. */
export class Switched extends NodeFsAdapter {
  failWrite: ((filePath: string) => boolean) | null = null;
  failRead: ((path: string) => boolean) | null = null;
  afterWrite: ((path: string) => void | Promise<void>) | null = null;
  /** Runs before a write (and before `failWrite` is asked): a promise here holds the write. */
  beforeWrite: ((filePath: string) => Promise<void>) | null = null;
  /** The same for a read. */
  beforeRead: ((filePath: string) => Promise<void>) | null = null;
  readonly writes: string[] = [];
  override async writeText(filePath: string, text: string): Promise<void> {
    if (this.beforeWrite) {
      await this.beforeWrite(filePath);
    }

    if (this.failWrite?.(filePath)) {
      this.writes.push(`FAIL ${filePath}`);

      throw new StorageError('io', `io: ${filePath}`, { path: filePath });
    }

    await super.writeText(filePath, text);
    this.writes.push(filePath);

    if (this.afterWrite) {
      await this.afterWrite(filePath);
    }
  }
  override async readText(filePath: string): Promise<string> {
    if (this.beforeRead) {
      await this.beforeRead(filePath);
    }

    if (this.failRead?.(filePath)) {
      throw new StorageError('io', `io: ${filePath}`, { path: filePath });
    }

    return super.readText(filePath);
  }
}

const roots: string[] = [];

afterEach(async () => {
  // The retries: a write that is still under way may put a file into the folder while it is removed
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

/** `contractsSchema()` reuses the id `pay` for a node and an edge, which `loadSchema` refuses: rename the edge. */
function ren(key: string) {
  return key === 'pay' ? 'e_pay' : key;
}

export function baseSchema(id: string): SchemaFile {
  const raw = contractsSchema();

  return {
    ...raw,
    id,
    name: 'Orders',
    edges: raw.edges.map((edge) => ({ ...edge, id: ren(edge.id) })),
    layout: {
      ...raw.layout,
      edges: Object.fromEntries(
        Object.entries(raw.layout.edges).map(([edgeId, value]) => [ren(edgeId), value]),
      ),
    },
  };
}

export function baseDoc(id: string): ContractsFile {
  const raw = contractsDoc();

  return {
    ...raw,
    schemaId: id,
    edges: Object.fromEntries(
      Object.entries(raw.edges).map(([edgeId, contracts]) => [ren(edgeId), contracts]),
    ),
  };
}

export interface WorldOptions {
  autosave?: boolean;
  /** Enter the contracts view (phase `ready`) before the test; else the phase stays `unloaded`. */
  isEntered?: boolean;
  /** A second schema in the project (for the switch of schema). */
  hasOtherSchema?: boolean;
  /** One more schema, `Third` (a second way out while the first one waits). */
  hasThirdSchema?: boolean;
  /** The storage the session gets instead of the adapter itself (a log of every operation, say). */
  wrap?: (switched: Switched) => StorageAdapter;
  schema?: (stage: SchemaFile) => SchemaFile;
  /** The contracts document; null — no contracts file at all. */
  doc?: ((contractsFile: ContractsFile) => ContractsFile) | null;
  /** Runs on the files before the session starts (external damage of the contracts, say). */
  before?: (paths: {
    schemaAbsolutePath: string;
    contractsAbsolutePath: string;
    manifestAbsolutePath: string;
    adapter: Switched;
  }) => Promise<void>;
}

async function addOther(adapter: Switched, project: Project) {
  return unwrap(await createSchema({ adapter, project }, 'Other', clockAt(FIRST_DAY))).schema.id;
}

async function addThird(adapter: Switched, dir: string) {
  const project = unwrap(await openProject(adapter, dir));

  return unwrap(await createSchema({ adapter, project }, 'Third', clockAt(FIRST_DAY))).schema.id;
}

async function writeContracts(
  target: { adapter: Switched; project: Project },
  id: string,
  change: WorldOptions['doc'],
) {
  const doc = (change ?? ((contractsFile) => contractsFile))(baseDoc(id))!;

  return unwrap(
    await saveContracts(
      target,
      { schemaId: id, doc, base: { kind: 'absent' } },
      clockAt(FIRST_DAY),
    ),
  ).project;
}

function pathsOf(project: Project, id: string) {
  const entry = project.manifest.schemas.find((listedEntry) => listedEntry.id === id)!;

  return {
    schemaAbsolutePath: path.join(project.dir, entry.file),
    contractsAbsolutePath: path.join(
      project.dir,
      `${entry.file.replace(/\.json$/, '')}.contracts.json`,
    ),
    manifestAbsolutePath: path.join(project.dir, 'project.json'),
  };
}

function openSchemaOf(model: ReturnType<typeof createProjectSession>) {
  const { session } = model.getSnapshot();

  if (session === null) {
    throw new Error('no schema is open');
  }

  return session;
}

async function openSheet(
  session: ReturnType<typeof createProjectSession>,
  { id, isEntered }: { id: string; isEntered: boolean },
) {
  const open = () => openSchemaOf(session);

  if (open().schemaId !== id) {
    session.select(id);
    await until(() => expect(open().schemaId).toBe(id));
  }

  if (isEntered) {
    await open().contracts.enter();
    expect(open().store.getState().contracts.kind).toBe('ready');
  }
}

function sessionOver(adapter: Switched, project: Project, options: WorldOptions) {
  const onLeave = vi.fn();
  // Read at every decision, so a test may switch autosave in the middle of a run
  const settings = { autosave: options.autosave ?? false };
  const session = createProjectSession({
    storage: options.wrap?.(adapter) ?? adapter,
    initial: project,
    isAutosaveOn: () => settings.autosave,
    onLeave,
  });

  return { session, settings, onLeave };
}

export async function createWorld(options: WorldOptions = {}) {
  const { isEntered = true } = options;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd733-'));

  roots.push(root);
  const adapter = new Switched();
  const emptyProject = unwrap(
    await createProject(adapter, { root, name: 'Proj' }, clockAt(FIRST_DAY)),
  );
  const created = unwrap(
    await createSchema({ adapter, project: emptyProject }, 'Orders', clockAt(FIRST_DAY)),
  );
  const id = created.schema.id;
  const otherId = options.hasOtherSchema ? await addOther(adapter, created.project) : null;
  const thirdId = options.hasThirdSchema ? await addThird(adapter, emptyProject.dir) : null;

  let project: Project = unwrap(await openProject(adapter, emptyProject.dir));
  const schema = (options.schema ?? ((stage) => stage))(baseSchema(id));

  project = unwrap(await saveSchema({ adapter, project }, schema, clockAt(FIRST_DAY)));

  if (options.doc !== null) {
    project = await writeContracts({ adapter, project }, id, options.doc);
  }

  const paths = pathsOf(project, id);
  const { schemaAbsolutePath, contractsAbsolutePath, manifestAbsolutePath } = paths;

  if (options.before) {
    await options.before({ ...paths, adapter });
  }

  const { session, settings, onLeave } = sessionOver(adapter, project, options);

  session.start();
  await nextTask();
  await until(() => expect(Boolean(session.getSnapshot().session)).toBe(true));
  const open = () => openSchemaOf(session);

  await openSheet(session, { id, isEntered });
  adapter.writes.length = 0;

  return {
    adapter,
    session,
    open,
    schemaAbsolutePath,
    contractsAbsolutePath,
    manifestAbsolutePath,
    onLeave,
    id,
    otherId,
    thirdId,
    settings,
    dir: project.dir,
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;

export async function direction(world: World) {
  const schema = JSON.parse(await fs.readFile(world.schemaAbsolutePath, 'utf8')) as SchemaFile;
  const contractsFile = JSON.parse(
    await fs.readFile(world.contractsAbsolutePath, 'utf8'),
  ) as ContractsFile;
  const from = schema.edges.find((edge) => edge.id === 'in')!.from.node;
  const dir = (contractsFile.edges.in![0] as { direction: string }).direction;

  return { from, dir, agree: (from === 'orders') === (dir === 'forward') };
}

export async function bytes(world: World) {
  return {
    schemaText: await fs.readFile(world.schemaAbsolutePath, 'utf8'),
    contracts: await fs.readFile(world.contractsAbsolutePath, 'utf8'),
  };
}

export function flags(world: World) {
  const state = world.open().store.getState();

  return {
    hasHalfSavedLink: state.hasHalfSavedLink,
    hasUnsavedLink: state.hasUnsavedLink,
    hasUnsavedSchema: state.hasUnsavedSchema,
    hasUnsavedContracts: state.hasUnsavedContracts,
  };
}

export function half(world: World) {
  return world.open().store.getState().hasHalfSavedLink;
}

export function reverse(world: World, id = 'in') {
  expect(world.open().store.getState().dispatch({ type: 'reverseEdge', id })).toEqual({ ok: true });
}

/** Fails the first write of project.json that follows the write of the contracts file (its stamp). */
export function failStampOnce(world: World) {
  let isArmed = false;
  let isDone = false;

  world.adapter.afterWrite = (filePath) => {
    if (filePath === world.contractsAbsolutePath && !isDone) {
      isArmed = true;
    }
  };

  world.adapter.failWrite = (filePath) => {
    if (filePath === world.manifestAbsolutePath && isArmed && !isDone) {
      isDone = true;

      return true;
    }

    return false;
  };
}

export function relativePaths(world: World, list: string[]) {
  return list.map((filePath) =>
    filePath
      .replace(`${world.dir}/`, '')
      .replace(/schemas\/[^/]*\.contracts\.json/, 'C')
      .replace(/schemas\/[^/]*\.json/, 'S'),
  );
}

export async function snap(world: World) {
  return {
    ...flags(world),
    isDirty: world.open().store.getState().isDirty,
    status: world.open().persistence.status,
    lastError: world.open().persistence.lastError?.message ?? null,
    writes: relativePaths(world, world.adapter.writes),
    disk: await direction(world),
  };
}

export function leaveQuestionOf(world: World) {
  return world.session.getSnapshot().leaveQuestion;
}

// A save that is held or fails at a named point, and the ways out of the open schema.

/**
 * The writes of a reversal in order: `C` the contracts file, `C-stamp` `project.json` after it, `S` the schema
 * file, `S-stamp` `project.json` after that. A failure at a point means that the points before it are on disk.
 */
export type Point = 'C' | 'C-stamp' | 'S' | 'S-stamp';

/** The words of a point for the name of a test. */
export const POINT_NAMES: Readonly<Record<Point, string>> = {
  C: 'the contracts file',
  'C-stamp': '"project.json" after the contracts',
  S: 'the schema file',
  'S-stamp': '"project.json" after the schema',
};

export interface Held {
  /** The write has come to the point and waits there. */
  reached: Promise<void>;
  release(): void;
}

/** Holds and failures of the writes by point, and the log of the writes that were done. */
export function diskOf(world: World) {
  let last: 'C' | 'S' | null = null;
  const holds: { point: Point; reach: () => void; gate: Promise<void> }[] = [];
  const failing = new Set<Point>();
  const written: string[] = [];
  let current: Point | null = null;
  const pointOf = (filePath: string): Point | null => {
    if (filePath === world.contractsAbsolutePath) {
      return 'C';
    }

    if (filePath === world.schemaAbsolutePath) {
      return 'S';
    }

    if (filePath === world.manifestAbsolutePath && last !== null) {
      return `${last}-stamp`;
    }

    return null;
  };

  world.adapter.beforeWrite = async (filePath) => {
    const point = pointOf(filePath);
    const at = holds.findIndex((hold) => hold.point === point);

    if (at >= 0) {
      const [held] = holds.splice(at, 1);

      held!.reach();
      await held!.gate;
    }

    current = point;
  };

  world.adapter.failWrite = () => current !== null && failing.has(current);

  world.adapter.afterWrite = (filePath) => {
    const point = pointOf(filePath);

    if (point === 'C' || point === 'S') {
      last = point;
    }

    written.push(point ?? path.basename(filePath));
  };

  return {
    written,
    failing,
    hold(point: Point): Held {
      let reach = () => {};
      let release = () => {};
      const reached = new Promise<void>((resolve) => {
        reach = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });

      holds.push({ point, reach, gate });

      return { reached, release };
    },
  };
}

// Kept from before any `vi.useFakeTimers()`: the files are real, so waiting for them takes real time
const realTimeout = globalThis.setTimeout;

export function realTick(ms = 1) {
  return new Promise<void>((resolve) => realTimeout(resolve, ms));
}

/** `until` that leaves a fake clock alone (`vi.waitFor` would move it). */
export async function untilReal(check: () => void | Promise<void>, tries = 2000): Promise<void> {
  for (let i = 1; ; i += 1) {
    try {
      await check();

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
export function go(world: World, way: Way): void {
  if (way === 'leave') {
    world.session.leave();
  } else if (way === 'select') {
    world.session.select(world.otherId!);
  } else {
    void world.session.create(NEW_NAME);
  }
}

/** How many times the way out was done, by what it leaves behind. */
export function timesDone(world: World, way: Way): number {
  if (way === 'leave') {
    return world.onLeave.mock.calls.length;
  }

  const { schemas } = world.session.getSnapshot().project.manifest;

  if (way === 'select') {
    return world.open().schemaId === world.otherId ? 1 : 0;
  }

  const made = schemas.filter((listedEntry) => listedEntry.name === NEW_NAME);

  return made.some((listedEntry) => listedEntry.id === world.open().schemaId) ? made.length : 0;
}

/** Counts the questions about leaving that were opened (a changed question is not a new one). */
export function countQuestions(world: World) {
  let open = leaveQuestionOf(world) !== null;
  const seen = { asked: 0 };

  world.session.subscribe(() => {
    const isAskedNow = leaveQuestionOf(world) !== null;

    if (isAskedNow && !open) {
      seen.asked += 1;
    }

    open = isAskedNow;
  });

  return seen;
}

/** The window asks to close; the guard of the app over the real unsaved work of the session. */
export function closeWindow(world: World) {
  const guard = createCloseGuard({
    getWork: () => world.session.unsavedWork,
    isAutosaveOn: () => world.settings.autosave,
  });
  const event = { preventDefault: vi.fn() };
  const run = { decided: false };
  const kinds: string[] = [];

  guard.subscribe(() => {
    const state = guard.getState();
    const kind = state.open && !state.isBusy ? (state.kind ?? 'unsaved') : null;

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
