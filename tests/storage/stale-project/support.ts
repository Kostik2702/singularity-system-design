// Several application windows over one project folder, each with a storage object, and so a write queue, of its own.
// Files are put and compared past the application; no expectation comes from the code.
import { expect } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import type {
  ContractsBase,
  ContractsLoad,
} from '@/common/types/storage/projects/contracts/contracts';
import type { Project } from '@/common/types/storage/projects/project';
import { StorageError } from '@/storage/errors';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createSchema,
  deleteSchema,
  loadContracts,
  loadSchema,
  openProject,
  renameSchema,
  saveContracts,
  saveSchema,
  setAsideContracts,
} from '@/storage/projects';
import { FIRST_DAY, HOLIDAY } from '@/storage/testing/clock';

export const at = { now: () => new Date(HOLIDAY) };

export function ok<Value>(
  result: { ok: true; value: Value } | { ok: false; error: unknown },
): Value {
  if (!result.ok) {
    return expect.fail(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

export type Op =
  | 'readText'
  | 'readBytes'
  | 'writeText'
  | 'writeBytes'
  | 'exists'
  | 'list'
  | 'mkdir'
  | 'remove'
  | 'removeEmptyDir';

/** `Op` is what every storage has; `fileMark` is optional, so a wrapped storage may never be asked it. */
export type LoggedOp = Op | 'fileMark';

interface ScriptedCall {
  op: LoggedOp;
  ends: string;
  nth: number;
}

/** The storage of one window: every call is logged and may be preceded by a script (which may throw instead). */
export class Tap implements StorageAdapter {
  log: { op: LoggedOp; path: string }[] = [];
  fileId?: (path: string) => Promise<string | null>;
  fileMark?: (path: string) => Promise<string | null>;
  private scripts: { op: LoggedOp; ends: string; skip: number; run: () => Promise<void> | void }[] =
    [];
  private broken: { op: LoggedOp; ends: string }[] = [];

  constructor(readonly inner: StorageAdapter) {
    if (inner.fileId !== undefined) {
      this.fileId = (path) => inner.fileId!(path);
    }

    if (inner.fileMark !== undefined) {
      this.fileMark = (path) =>
        this.go('fileMark', path, () => inner.fileMark?.(path) ?? Promise.resolve(null));
    }
  }

  /** Runs `run` right before the `nth` call (from now on) of `op` on a path that ends with `ends`. */
  before({ op, ends, nth }: ScriptedCall, run: () => Promise<void> | void): void {
    this.scripts.push({ op, ends, skip: nth - 1, run });
  }
  /** Every call of `op` on the path rejects with `io` until `mend`. */
  break(op: LoggedOp, ends: string): void {
    this.broken.push({ op, ends });
  }
  mend(): void {
    this.broken = [];
  }
  isBroken(op: LoggedOp, ends?: string): boolean {
    return this.broken.some(
      (broken) => broken.op === op && (ends === undefined || broken.ends === ends),
    );
  }
  /** Drops the scripts that have not run. */
  forget(): void {
    this.scripts = [];
  }

  private async go<Value>(op: LoggedOp, path: string, call: () => Promise<Value>): Promise<Value> {
    this.log.push({ op, path });

    for (const script of [...this.scripts]) {
      if (script.op !== op || !path.endsWith(script.ends)) {
        continue;
      }

      if (script.skip > 0) {
        script.skip -= 1;
        continue;
      }

      this.scripts.splice(this.scripts.indexOf(script), 1);
      await script.run();
    }

    if (this.broken.some((broken) => broken.op === op && path.endsWith(broken.ends))) {
      throw new StorageError('io', `broken ${op}: ${path}`, { path });
    }

    return call();
  }

  join(...parts: string[]): string {
    return this.inner.join(...parts);
  }
  readText(path: string): Promise<string> {
    return this.go('readText', path, () => this.inner.readText(path));
  }
  readBytes(path: string): Promise<Uint8Array> {
    return this.go('readBytes', path, () => this.inner.readBytes(path));
  }
  writeText(path: string, text: string): Promise<void> {
    return this.go('writeText', path, () => this.inner.writeText(path, text));
  }
  writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    return this.go('writeBytes', path, () => this.inner.writeBytes(path, bytes));
  }
  exists(path: string): Promise<boolean> {
    return this.go('exists', path, () => this.inner.exists(path));
  }
  list(dir: string): Promise<StorageEntry[]> {
    return this.go('list', dir, () => this.inner.list(dir));
  }
  mkdir(dir: string): Promise<void> {
    return this.go('mkdir', dir, () => this.inner.mkdir(dir));
  }
  remove(path: string): Promise<void> {
    return this.go('remove', path, () => this.inner.remove(path));
  }
  removeEmptyDir(path: string): Promise<void> {
    return this.go('removeEmptyDir', path, () => this.inner.removeEmptyDir(path));
  }
}

/** Memory where every file has an id of its own, as a file system that gives them. */
export class MemoryWithIds extends MemoryStorage {
  async fileId(path: string): Promise<string | null> {
    const isThere = await this.exists(path);

    return isThere ? `mem:${path}` : null;
  }
}

/** The text of the file, or null when there is none. */
export async function textAt(world: World, file: string): Promise<string | null> {
  const isThere = await world.has(file);

  return isThere ? world.get(file) : null;
}

/** A schema of two nodes and an edge; `mark` becomes one more node: by it an edit is recognised. */
export function schemaOf(id: string, name: string, mark?: string): SchemaFile {
  const schema = {
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes: [
      { id: 'n_1', type: 'client', name: `Of ${id}` },
      { id: 'n_2', type: 'service', name: 'Billing' },
    ],
    edges: [{ id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_2' } }],
    layout: {
      nodes: {
        n_1: { x: 0, y: 0 },
        n_2: { x: 300, y: 0 },
      },
      edges: { e_1: { waypoints: [] } },
    },
  };

  if (mark !== undefined) {
    schema.nodes.push({ id: 'n_mark', type: 'service', name: mark });
    Object.assign(schema.layout.nodes, { n_mark: { x: 600, y: 0 } });
  }

  return schema as unknown as SchemaFile;
}

export function contractsOf(schemaId: string, path = `/of/${schemaId}`): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
  } as unknown as ContractsFile;
}

export function toJsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function markOf(schema: { nodes: { id: string; name: string }[] }): string | undefined {
  return schema.nodes.find((node) => node.id === 'n_mark')?.name;
}

export interface RawEntry {
  id: string;
  file: string;
  name: string;
  [key: string]: unknown;
}

const DIR_NAME = 'proj';

/** The bytes, or null for a file that left the folder after it was listed: a snapshot is not instant. */
async function bytesUnlessGone(storage: StorageAdapter, path: string): Promise<Uint8Array | null> {
  try {
    return await storage.readBytes(path);
  } catch (error) {
    if (error instanceof StorageError && error.code === 'not_found') {
      return null;
    }

    throw error;
  }
}

/** The project folder, seen and changed past the application. */
export class Folder {
  readonly dir: string;
  constructor(
    readonly inner: StorageAdapter,
    readonly root: string,
  ) {
    this.dir = inner.join(root, DIR_NAME);
  }
  path(relativePath: string): string {
    return this.inner.join(this.dir, ...relativePath.split('/'));
  }
  put(relativePath: string, content: string): Promise<void> {
    return this.inner.writeText(this.path(relativePath), content);
  }
  get(relativePath: string): Promise<string> {
    return this.inner.readText(this.path(relativePath));
  }
  remove(relativePath: string): Promise<void> {
    return this.inner.remove(this.path(relativePath));
  }
  async has(relativePath: string): Promise<boolean> {
    return this.inner.exists(this.path(relativePath));
  }
  async move(from: string, to: string): Promise<void> {
    await this.put(to, await this.get(from));
    await this.remove(from);
  }
  async swap(one: string, two: string): Promise<void> {
    const [first, second] = [await this.get(one), await this.get(two)];

    await this.put(one, second);
    await this.put(two, first);
  }
  /** Every file below `from` (the project folder by default): path -> bytes as latin-1. */
  async snap(from = this.dir): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const walk = async (dir: string, prefix: string): Promise<void> => {
      for (const entry of await this.inner.list(dir)) {
        const full = this.inner.join(dir, entry.name);

        if (entry.kind === 'dir') {
          await walk(full, `${prefix}${entry.name}/`);
        } else {
          const bytes = await bytesUnlessGone(this.inner, full);

          if (bytes !== null) {
            out[`${prefix}${entry.name}`] = Buffer.from(bytes).toString('latin1');
          }
        }
      }
    };

    await walk(from, '');

    return out;
  }
  async names(): Promise<string[]> {
    return Object.keys(await this.snap())
      .filter((key) => key.startsWith('schemas/'))
      .map((key) => key.slice('schemas/'.length))
      .sort();
  }
  async raw(): Promise<{ schemas: RawEntry[]; [key: string]: unknown }> {
    return JSON.parse(await this.get('project.json')) as never;
  }
  async entries(): Promise<RawEntry[]> {
    return (await this.raw()).schemas;
  }
  /** `id -> file` of project.json, in its order. */
  async places(): Promise<[string, string][]> {
    return (await this.entries()).map((entry) => [entry.id, entry.file]);
  }
  async fileOf(id: string): Promise<string | undefined> {
    return (await this.entries()).find((entry) => entry.id === id)?.file;
  }
  async edit(change: (entries: RawEntry[]) => RawEntry[]): Promise<void> {
    const raw = await this.raw();

    await this.put('project.json', toJsonText({ ...raw, schemas: change(raw.schemas) }));
  }
  /** The node an edit left in the file of the schema as the project reopened now shows it. */
  async markIn(id: string): Promise<string | undefined> {
    const tap = new Tap(this.inner);
    const project = ok(await openProject(tap, this.dir));

    return markOf(ok(await loadSchema(tap, project, id)) as never);
  }
  /** The project opens again, no two entries name one file, every schema loads. Returns the reopened project. */
  async healthy(): Promise<Project> {
    const places = (await this.places()).map(([, file]) => file);

    expect(new Set(places).size, `one entry per file: ${places.join()}`).toBe(places.length);
    const tap = new Tap(this.inner);
    const project = ok(await openProject(tap, this.dir));

    for (const entry of project.manifest.schemas) {
      ok(await loadSchema(tap, project, entry.id));
    }

    return project;
  }
}

function baseOf(read: ContractsLoad, schemaFile: string): ContractsBase | undefined {
  if (read.kind === 'foreign') {
    return undefined;
  }

  if (read.kind !== 'ours') {
    return read;
  }

  const { doc, mark = null } = read;

  return { kind: 'ours', file: contractsFileOf(schemaFile), mark, doc };
}

/** One window: the project as it was read when the window opened it, and what its operations gave back since. */
export class Window {
  /** What the window knows of the contracts files: read when it entered, then what each write answered. */
  private readonly bases = new Map<string, ContractsBase>();

  constructor(
    readonly storage: Tap,
    public project: Project,
  ) {}
  name(id: string): string {
    return this.project.manifest.schemas.find((entry) => entry.id === id)?.name ?? id;
  }
  fileOf(id: string): string | undefined {
    return this.project.manifest.schemas.find((entry) => entry.id === id)?.file;
  }
  /**
   * The window reads the contracts of every schema of its project once, past its own log. A file it cannot
   * show as its own leaves no base: a session would not write it.
   */
  async enter(past: StorageAdapter): Promise<void> {
    for (const { id, file } of this.project.manifest.schemas) {
      const read = await loadContracts({ adapter: past, project: this.project }, id, {
        shouldAskMark: true,
      });

      if (read.ok) {
        this.learn(id, baseOf(read.value, file));
      }
    }
  }
  private learn(id: string, base: ContractsBase | undefined): void {
    if (base !== undefined) {
      this.bases.set(id, base);
    }
  }
  private keep<Result extends { ok: boolean }>(
    result: Result,
    project: (done: Result & { ok: true }) => Project,
  ): Result {
    if (result.ok) {
      this.project = project(result as Result & { ok: true });
    }

    return result;
  }
  async save(id: string, mark: string) {
    const result = await saveSchema(
      { adapter: this.storage, project: this.project },
      schemaOf(id, this.name(id), mark),
      at,
    );

    return this.keep(result, (done) => (done as unknown as { value: Project }).value);
  }
  async rename(id: string, name: string) {
    const result = await renameSchema(
      { adapter: this.storage, project: this.project },
      { schemaId: id, name },
      at,
    );

    return this.keep(result, (done) => (done as unknown as { value: Project }).value);
  }
  async drop(id: string) {
    const result = await deleteSchema({ adapter: this.storage, project: this.project }, id, at);

    return this.keep(result, (done) => (done as unknown as { value: Project }).value);
  }
  async create(name: string) {
    const result = await createSchema({ adapter: this.storage, project: this.project }, name, at);

    if (result.ok) {
      this.learn(result.value.schema.id, { kind: 'absent' });
    }

    return this.keep(
      result,
      (done) => (done as unknown as { value: { project: Project } }).value.project,
    );
  }
  /** The base the window holds: of its entry, or of its last write that learnt something. */
  ours(id: string): ContractsBase {
    const base = this.bases.get(id);

    if (base === undefined) {
      throw new Error(`the window never read the contracts of ${id}`);
    }

    return base;
  }
  async contracts(id: string, path: string, base = this.ours(id)) {
    const result = await saveContracts(
      { adapter: this.storage, project: this.project },
      { schemaId: id, doc: contractsOf(id, path), base },
      at,
    );

    this.learn(id, result.base);

    return this.keep(
      result,
      (done) => (done as unknown as { value: { project: Project } }).value.project,
    );
  }
  /** `file`: the contracts file the user was told about */
  async startOver(id: string, file?: string) {
    const options: Parameters<typeof setAsideContracts>[2] = { ...at };

    if (file !== undefined) {
      options.file = file;
    }

    const result = await setAsideContracts(
      { adapter: this.storage, project: this.project },
      id,
      options,
    );

    this.learn(id, result.base);

    return this.keep(
      result,
      (done) => (done as unknown as { value: { project: Project } }).value.project,
    );
  }
  load(id: string) {
    return loadSchema(this.storage, this.project, id);
  }
  loadContracts(id: string) {
    return loadContracts({ adapter: this.storage, project: this.project }, id);
  }
}

export interface Seed {
  id: string;
  name: string;
  file: string;
  /** Without contracts when false. */
  hasContracts?: boolean;
  more?: Record<string, unknown>;
}

export const SCHEMA_X: Seed = { id: 'sch_x', name: 'x', file: 'schemas/x.json' };
export const SCHEMA_Z: Seed = { id: 'sch_z', name: 'z', file: 'schemas/z.json' };
export const SCHEMA_A: Seed = { id: 'sch_a', name: 'a', file: 'schemas/a.json' };
export const SCHEMA_B: Seed = { id: 'sch_b', name: 'b', file: 'schemas/b.json' };
export const SCHEMA_D: Seed = { id: 'sch_d', name: 'd', file: 'schemas/d.json' };
export const SCHEMA_Q: Seed = { id: 'sch_q', name: 'q', file: 'schemas/q.json' };

export class World extends Folder {
  async open(): Promise<Window> {
    const tap = new Tap(this.inner);
    const project = ok(await openProject(tap, this.dir));

    const window = new Window(tap, project);

    await window.enter(this.inner);
    tap.log = [];

    return window;
  }
}

/** A project with these schemas, each with contracts of its own, written without the application. */
export async function makeWorld(
  inner: StorageAdapter,
  root: string,
  seeds: readonly Seed[],
): Promise<World> {
  const world = new World(inner, root);

  await inner.mkdir(world.path('schemas'));

  for (const seed of seeds) {
    await inner.mkdir(world.path(seed.file.split('/').slice(0, -1).join('/')));
    await world.put(seed.file, toJsonText(schemaOf(seed.id, seed.name)));

    if (seed.hasContracts !== false) {
      await world.put(contractsFileOf(seed.file), toJsonText(contractsOf(seed.id)));
    }
  }

  await world.put(
    'project.json',
    toJsonText({
      formatVersion: 1,
      id: 'prj_1',
      name: 'Proj',
      createdAt: FIRST_DAY,
      updatedAt: FIRST_DAY,
      schemas: seeds.map(({ id, file, name, more }) => ({ id, file, name, ...more })),
    }),
  );

  return world;
}

export async function memoryWorld(
  seeds: readonly Seed[] = [SCHEMA_X, SCHEMA_Z],
  { hasFileIds = false }: { hasFileIds?: boolean } = {},
): Promise<World> {
  const inner = hasFileIds ? new MemoryWithIds() : new MemoryStorage();

  await inner.mkdir('/work');

  return makeWorld(inner, '/work', seeds);
}

/**
 * The second window deletes X and makes Y of the same name, fills it and writes its contracts: Y has `x.json`.
 * Returns the id of Y and the second window.
 */
export async function namesake(world: World): Promise<{ idY: string; two: Window }> {
  const two = await world.open();

  ok(await two.drop(SCHEMA_X.id));
  const made = ok(await two.create('x'));
  const idY = made.schema.id;

  ok(await two.save(idY, 'of Y'));
  ok(await two.contracts(idY, '/y'));
  expect(await world.fileOf(idY)).toBe('schemas/x.json');

  return { idY, two };
}

/** What `snap` holds under the names given. */
export function part(snap: Record<string, string>, names: readonly string[]) {
  return Object.fromEntries(names.map((name) => [name, snap[name]]));
}

export const OF_Y = ['schemas/x.json', 'schemas/x.contracts.json'] as const;

export function without(snap: Record<string, string>, ...names: string[]) {
  return Object.fromEntries(Object.entries(snap).filter(([key]) => !names.includes(key)));
}
