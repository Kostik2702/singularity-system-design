// SSD-789 (tester): several application windows over one project folder. Every window has a storage object of its own
// (so a write queue of its own, as two processes have) over the same files. The files are put, read and compared past
// the application; the expectations of the suites come from the ticket, never from the code under test.
import { expect } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import type { ContractsBase } from '@/common/types/storage/contracts';
import type { Project } from '@/common/types/storage/project';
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

export const T0 = '2026-01-01T00:00:00.000Z';
export const T9 = '2026-12-25T10:00:00.000Z';
export const at = { now: () => new Date(T9) };

export function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    return expect.fail(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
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

/** The storage of one window: every call is logged and may be preceded by a script (which may throw instead). */
export class Tap implements StorageAdapter {
  log: { op: Op; path: string }[] = [];
  fileId?: (path: string) => Promise<string | null>;
  private scripts: { op: Op; ends: string; skip: number; run: () => Promise<void> | void }[] = [];
  private broken: { op: Op; ends: string }[] = [];

  constructor(readonly inner: StorageAdapter) {
    if (inner.fileId !== undefined) {
      this.fileId = (path) => inner.fileId!(path);
    }
  }

  /** Runs `run` right before the `nth` call (from now on) of `op` on a path that ends with `ends`. */
  before(op: Op, ends: string, nth: number, run: () => Promise<void> | void): void {
    this.scripts.push({ op, ends, skip: nth - 1, run });
  }
  /** Every call of `op` on the path rejects with `io` until `mend`. */
  break(op: Op, ends: string): void {
    this.broken.push({ op, ends });
  }
  mend(): void {
    this.broken = [];
  }
  isBroken(op: Op, ends?: string): boolean {
    return this.broken.some((b) => b.op === op && (ends === undefined || b.ends === ends));
  }
  /** Drops the scripts that have not run. */
  forget(): void {
    this.scripts = [];
  }

  private async go<T>(op: Op, path: string, call: () => Promise<T>): Promise<T> {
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

    if (this.broken.some((b) => b.op === op && path.endsWith(b.ends))) {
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
    return (await this.exists(path)) ? `mem:${path}` : null;
  }
}

/** A schema of two nodes and an edge; `mark` becomes one more node: by it an edit is recognised. */
export const schemaOf = (id: string, name: string, mark?: string): SchemaFile =>
  ({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes: [
      { id: 'n_1', type: 'client', name: `Of ${id}` },
      { id: 'n_2', type: 'service', name: 'Billing' },
      ...(mark === undefined ? [] : [{ id: 'n_mark', type: 'service', name: mark }]),
    ],
    edges: [{ id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_2' } }],
    layout: {
      nodes: {
        n_1: { x: 0, y: 0 },
        n_2: { x: 300, y: 0 },
        ...(mark === undefined ? {} : { n_mark: { x: 600, y: 0 } }),
      },
      edges: { e_1: { waypoints: [] } },
    },
  }) as unknown as SchemaFile;

export const contractsOf = (schemaId: string, path = `/of/${schemaId}`): ContractsFile =>
  ({
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
  }) as unknown as ContractsFile;

export const text = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
export const markOf = (schema: { nodes: { id: string; name: string }[] }): string | undefined =>
  schema.nodes.find((n) => n.id === 'n_mark')?.name;

export interface RawEntry {
  id: string;
  file: string;
  name: string;
  [key: string]: unknown;
}

const DIR_NAME = 'proj';

/** The project folder, seen and changed past the application. */
export class Folder {
  readonly dir: string;
  constructor(
    readonly inner: StorageAdapter,
    readonly root: string,
  ) {
    this.dir = inner.join(root, DIR_NAME);
  }
  path(rel: string): string {
    return this.inner.join(this.dir, ...rel.split('/'));
  }
  put(rel: string, content: string): Promise<void> {
    return this.inner.writeText(this.path(rel), content);
  }
  get(rel: string): Promise<string> {
    return this.inner.readText(this.path(rel));
  }
  remove(rel: string): Promise<void> {
    return this.inner.remove(this.path(rel));
  }
  async has(rel: string): Promise<boolean> {
    return this.inner.exists(this.path(rel));
  }
  async move(from: string, to: string): Promise<void> {
    await this.put(to, await this.get(from));
    await this.remove(from);
  }
  async swap(one: string, two: string): Promise<void> {
    const [a, b] = [await this.get(one), await this.get(two)];

    await this.put(one, b);
    await this.put(two, a);
  }
  /** Every file below `from` (the project folder by default): path -> bytes as latin-1. */
  async snap(from = this.dir): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const walk = async (dir: string, prefix: string): Promise<void> => {
      for (const e of await this.inner.list(dir)) {
        const full = this.inner.join(dir, e.name);

        if (e.kind === 'dir') {
          await walk(full, `${prefix}${e.name}/`);
        } else {
          out[`${prefix}${e.name}`] = Buffer.from(await this.inner.readBytes(full)).toString(
            'latin1',
          );
        }
      }
    };

    await walk(from, '');

    return out;
  }
  async names(): Promise<string[]> {
    return Object.keys(await this.snap())
      .filter((n) => n.startsWith('schemas/'))
      .map((n) => n.slice('schemas/'.length))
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
    return (await this.entries()).map((e) => [e.id, e.file]);
  }
  async fileOf(id: string): Promise<string | undefined> {
    return (await this.entries()).find((e) => e.id === id)?.file;
  }
  async edit(change: (entries: RawEntry[]) => RawEntry[]): Promise<void> {
    const raw = await this.raw();

    await this.put('project.json', text({ ...raw, schemas: change(raw.schemas) }));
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

/** One window: the project as it was read when the window opened it, and what its operations gave back since. */
export class Window {
  constructor(
    readonly st: Tap,
    public project: Project,
  ) {}
  name(id: string): string {
    return this.project.manifest.schemas.find((e) => e.id === id)?.name ?? id;
  }
  fileOf(id: string): string | undefined {
    return this.project.manifest.schemas.find((e) => e.id === id)?.file;
  }
  private keep<R extends { ok: boolean }>(r: R, project: (r: R & { ok: true }) => Project): R {
    if (r.ok) {
      this.project = project(r as R & { ok: true });
    }

    return r;
  }
  async save(id: string, mark: string) {
    const r = await saveSchema(
      { adapter: this.st, project: this.project },
      schemaOf(id, this.name(id), mark),
      at,
    );

    return this.keep(r, (done) => (done as unknown as { value: Project }).value);
  }
  async rename(id: string, name: string) {
    const r = await renameSchema(
      { adapter: this.st, project: this.project },
      { schemaId: id, name },
      at,
    );

    return this.keep(r, (done) => (done as unknown as { value: Project }).value);
  }
  async drop(id: string) {
    const r = await deleteSchema({ adapter: this.st, project: this.project }, id, at);

    return this.keep(r, (done) => (done as unknown as { value: Project }).value);
  }
  async create(name: string) {
    const r = await createSchema({ adapter: this.st, project: this.project }, name, at);

    return this.keep(
      r,
      (done) => (done as unknown as { value: { project: Project } }).value.project,
    );
  }
  /** The base a session has after it read the contracts of the schema: `ours` with the file they came from. */
  ours(id: string): ContractsBase {
    return { kind: 'ours', file: contractsFileOf(this.fileOf(id)!) };
  }
  async contracts(id: string, path: string, base = this.ours(id)) {
    const r = await saveContracts(
      { adapter: this.st, project: this.project },
      { schemaId: id, doc: contractsOf(id, path), base },
      at,
    );

    return this.keep(
      r,
      (done) => (done as unknown as { value: { project: Project } }).value.project,
    );
  }
  /** `file`: the contracts file the user was told about (G-51). */
  async startOver(id: string, file?: string) {
    const r = await setAsideContracts({ adapter: this.st, project: this.project }, id, {
      ...at,
      ...(file === undefined ? {} : { file }),
    });

    return this.keep(
      r,
      (done) => (done as unknown as { value: { project: Project } }).value.project,
    );
  }
  load(id: string) {
    return loadSchema(this.st, this.project, id);
  }
  loadContracts(id: string) {
    return loadContracts({ adapter: this.st, project: this.project }, id);
  }
}

export interface Seed {
  id: string;
  name: string;
  file: string;
  /** Without contracts when false. */
  contracts?: boolean;
  more?: Record<string, unknown>;
}
export const X: Seed = { id: 'sch_x', name: 'x', file: 'schemas/x.json' };
export const Z: Seed = { id: 'sch_z', name: 'z', file: 'schemas/z.json' };
export const A: Seed = { id: 'sch_a', name: 'a', file: 'schemas/a.json' };
export const B: Seed = { id: 'sch_b', name: 'b', file: 'schemas/b.json' };
export const D: Seed = { id: 'sch_d', name: 'd', file: 'schemas/d.json' };
export const Q: Seed = { id: 'sch_q', name: 'q', file: 'schemas/q.json' };

export class World extends Folder {
  async open(): Promise<Window> {
    const tap = new Tap(this.inner);
    const project = ok(await openProject(tap, this.dir));

    tap.log = [];

    return new Window(tap, project);
  }
}

/** A project with these schemas, each with contracts of its own, written without the application. */
export async function makeWorld(
  inner: StorageAdapter,
  root: string,
  seeds: readonly Seed[],
): Promise<World> {
  const w = new World(inner, root);

  await inner.mkdir(w.path('schemas'));

  for (const seed of seeds) {
    await inner.mkdir(w.path(seed.file.split('/').slice(0, -1).join('/')));
    await w.put(seed.file, text(schemaOf(seed.id, seed.name)));

    if (seed.contracts !== false) {
      await w.put(contractsFileOf(seed.file), text(contractsOf(seed.id)));
    }
  }

  await w.put(
    'project.json',
    text({
      formatVersion: 1,
      id: 'prj_1',
      name: 'Proj',
      createdAt: T0,
      updatedAt: T0,
      schemas: seeds.map(({ id, file, name, more }) => ({ id, file, name, ...more })),
    }),
  );

  return w;
}

export async function memoryWorld(seeds: readonly Seed[] = [X, Z], ids = false): Promise<World> {
  const inner = ids ? new MemoryWithIds() : new MemoryStorage();

  await inner.mkdir('/work');

  return makeWorld(inner, '/work', seeds);
}

/**
 * The second window deletes X and makes Y of the same name, fills it and writes its contracts: Y has `x.json`.
 * Returns the id of Y and the second window.
 */
export async function namesake(w: World): Promise<{ y: string; two: Window }> {
  const two = await w.open();

  ok(await two.drop(X.id));
  const made = ok(await two.create('x'));
  const y = made.schema.id;

  ok(await two.save(y, 'of Y'));
  ok(await two.contracts(y, '/y'));
  expect(await w.fileOf(y)).toBe('schemas/x.json');

  return { y, two };
}

/** What `snap` holds under the names given. */
export const part = (snap: Record<string, string>, names: readonly string[]) =>
  Object.fromEntries(names.map((n) => [n, snap[n]]));
export const OF_Y = ['schemas/x.json', 'schemas/x.contracts.json'] as const;
export const without = (snap: Record<string, string>, ...names: string[]) =>
  Object.fromEntries(Object.entries(snap).filter(([n]) => !names.includes(n)));
