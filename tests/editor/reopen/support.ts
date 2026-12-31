// The disk of these suites writes as src-tauri/src/atomic_write.rs does: into a temporary file that then replaces the
// target, and the write fails when the temporary file is gone by then.
import { expect, vi } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import { loadContracts, loadSchema, openProject } from '@/storage/projects';
import { contractsOf, ok, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import { FIRST_DAY } from '@/storage/testing/clock';

export { ok, toJsonText };

export type Op =
  | 'readText'
  | 'readBytes'
  | 'writeText'
  | 'writeBytes'
  | 'exists'
  | 'list'
  | 'mkdir'
  | 'remove'
  | 'removeEmptyDir'
  | 'fileMark';

/** `call`: before anything is done; `temp`: a write whose temporary file lies on the disk and has not replaced yet. */
type Stage = 'call' | 'temp';
type Match = (path: string) => boolean;

export interface Held {
  /** The call has come to the hold. */
  reached(): boolean;
  release(): void;
  /** The call fails instead of going on. */
  fail(): void;
}

interface Hold {
  op: Op;
  match: Match;
  stage: Stage;
  hit: () => void;
  gate: Promise<void>;
}

function nameAt(path: string): number {
  return path.lastIndexOf('/') + 1;
}

export class TempDisk implements StorageAdapter {
  /** Every call, at its start. */
  readonly log: { op: Op; path: string }[] = [];
  /** The writes that ended well, and what a test adds: the order of the events. */
  readonly events: string[] = [];
  /** Temporary files of running writes that somebody else deleted. */
  readonly stolen: string[] = [];
  /** Only where the inner storage has one. */
  fileMark?: (path: string) => Promise<string | null>;
  /** Asked before a call and before the replacement of a file; may wait or throw. */
  before: ((op: Op, path: string, stage: Stage) => Promise<void> | void) | null = null;
  private readonly live = new Set<string>();
  private readonly holds: Hold[] = [];
  private failures: { op: Op; match: Match; times: number }[] = [];
  private nonce = 0;

  constructor(
    readonly inner: StorageAdapter = new MemoryStorage(),
    /** Puts the temporary file in the place of the file. */
    private readonly replace: (temp: string, path: string) => Promise<void> = async (
      temp,
      path,
    ) => {
      const bytes = await inner.readBytes(temp);

      await inner.remove(temp);
      await inner.writeBytes(path, bytes);
    },
  ) {
    if (inner.fileMark !== undefined) {
      this.fileMark = (path) =>
        this.go('fileMark', path, () => inner.fileMark?.(path) ?? Promise.resolve(null));
    }
  }

  /** The next call of `op` on the path waits at the stage. */
  hold(op: Op, match: Match | string, stage: Stage = 'call'): Held {
    let hasHit = false;
    let release = () => {};
    let reject: (error: Error) => void = () => {};
    const gate = new Promise<void>((resolve, no) => {
      release = resolve;
      reject = no;
    });

    gate.catch(() => undefined);

    this.holds.push({
      op,
      match: typeof match === 'string' ? (path) => path.endsWith(match) : match,
      stage,
      hit: () => {
        hasHit = true;
      },
      gate,
    });

    return {
      reached: () => hasHit,
      release,
      fail: () => reject(new StorageError('io', 'refused by the test')),
    };
  }

  failOn(op: Op, match: Match | string, times = Infinity): void {
    const accepts = typeof match === 'string' ? (path: string) => path.endsWith(match) : match;

    this.failures.push({ op, match: accepts, times });
  }
  mend(): void {
    this.failures = [];
  }

  writesOf(ends: string): number {
    return this.log.filter((call) => call.op === 'writeText' && call.path.endsWith(ends)).length;
  }
  writes(): number {
    return this.log.filter((call) => call.op === 'writeText' || call.op === 'writeBytes').length;
  }

  private async pass(op: Op, path: string, stage: Stage): Promise<void> {
    const at = this.holds.findIndex(
      (hold) => hold.op === op && hold.stage === stage && hold.match(path),
    );

    if (at >= 0) {
      const [held] = this.holds.splice(at, 1);

      held!.hit();
      await held!.gate;
    }

    await this.before?.(op, path, stage);
  }
  private async go<Value>(op: Op, path: string, call: () => Promise<Value>): Promise<Value> {
    this.log.push({ op, path });
    await this.pass(op, path, 'call');
    const failure = this.failures.find(
      (entry) => entry.times > 0 && entry.op === op && entry.match(path),
    );

    if (failure !== undefined) {
      failure.times -= 1;

      throw new StorageError('io', `refused ${op}: ${path}`, { path });
    }

    return call();
  }
  private write(
    op: 'writeText' | 'writeBytes',
    path: string,
    put: (filePath: string) => Promise<void>,
  ) {
    return this.go(op, path, async () => {
      this.nonce += 1;
      const temp = `${path.slice(0, nameAt(path))}.${path.slice(nameAt(path))}.w${this.nonce}.tmp`;

      this.live.add(temp);

      try {
        await put(temp);
        await this.pass(op, path, 'temp');

        const isTempThere = await this.inner.exists(temp);

        if (!isTempThere) {
          throw new StorageError('io', `the temporary file is gone: ${temp}`, { path });
        }

        await this.replace(temp, path);
        this.events.push(`written ${path.slice(nameAt(path))}`);
      } catch (error) {
        await this.inner.remove(temp).catch(() => undefined);

        throw error;
      } finally {
        this.live.delete(temp);
      }
    });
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
  writeText(path: string, content: string): Promise<void> {
    return this.write('writeText', path, (filePath) => this.inner.writeText(filePath, content));
  }
  writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    return this.write('writeBytes', path, (filePath) => this.inner.writeBytes(filePath, bytes));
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
    if (this.live.has(path)) {
      this.stolen.push(path.slice(nameAt(path)));
    }

    return this.go('remove', path, () => this.inner.remove(path));
  }
  removeEmptyDir(path: string): Promise<void> {
    return this.go('removeEmptyDir', path, () => this.inner.removeEmptyDir(path));
  }
}

// Kept from before any fake clock: neither depends on the clock of the test
const realTimeout = globalThis.setTimeout;

function turn(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}

export function wait(ms: number): Promise<void> {
  return new Promise((done) => realTimeout(done, ms));
}

async function spin(turns: number): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await turn();
  }
}

/**
 * The disk is in memory, so a few turns of the event loop are enough; a release is noticed by `setTimeout(…, 0)`, so a
 * real timer set after the action runs after it. With `turns` only the turns run: a walk stops work half-way.
 */
export async function calm(turns?: number): Promise<void> {
  await spin(turns ?? 60);

  if (turns !== undefined) {
    return;
  }

  await wait(1);
  await spin(60);
}

/** Turns first, then real time (for the files of the real disk). */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !done(); i += 1) {
    await turn();
  }

  for (let i = 0; i < 500 && !done(); i += 1) {
    await wait(5);
  }
}

/** A promise that is watched; `end` fails the test by an assertion, not by a timeout, when it never settles. */
export function watch<Value>(promise: Promise<Value>, what: string, disk?: TempDisk) {
  let isSettled = false;
  const mark = () => {
    isSettled = true;
    disk?.events.push(what);
  };

  promise.then(mark, mark);

  return {
    settled: () => isSettled,
    end: async (): Promise<Value> => {
      await until(() => isSettled);
      expect(isSettled, `${what}: has ended`).toBe(true);

      return promise;
    },
  };
}

/** The call has come to its hold, or the test fails here. */
export async function arrive(held: Held, what: string): Promise<void> {
  await until(held.reached);
  expect(held.reached(), `${what}: the write has come to the hold`).toBe(true);
}

export const CONTRACTS_PATH_X = {
  id: 's_x',
  name: 'X',
  file: 'schemas/x.json',
  contracts: 'schemas/x.contracts.json',
};
export const CONTRACTS_PATH_Y = {
  id: 's_y',
  name: 'Y',
  file: 'schemas/y.json',
  contracts: 'schemas/y.contracts.json',
};

/** Puts the project P with the schemas X and Y, one contract in each, past the application. */
export async function putProject(inner: StorageAdapter, dir: string, id = 'p_p'): Promise<void> {
  await inner.mkdir(inner.join(dir, 'schemas'));

  for (const seed of [CONTRACTS_PATH_X, CONTRACTS_PATH_Y]) {
    const schema = schemaOf(seed.id, seed.name) as unknown as { edges: object[] };

    schema.edges = schema.edges.map((edge) => ({ ...edge, contractCount: 1 }));
    // The responsibility is turned round by a reversal, so a reversal changes both files
    const doc = contractsOf(seed.id) as unknown as { edges: Record<string, object[]> };

    doc.edges.e_1 = doc.edges.e_1!.map((contract) => ({
      ...contract,
      responsibility: { from: 'A' },
    }));
    await inner.writeText(inner.join(dir, seed.file), toJsonText(schema));
    await inner.writeText(inner.join(dir, seed.contracts), toJsonText(doc));
  }

  const entries = [CONTRACTS_PATH_X, CONTRACTS_PATH_Y].map(({ id: schemaId, name, file }) => ({
    id: schemaId,
    file,
    name,
    updatedAt: FIRST_DAY,
  }));
  const root = { formatVersion: 1, id, name: 'P', createdAt: FIRST_DAY, updatedAt: FIRST_DAY };

  await inner.writeText(inner.join(dir, 'project.json'), toJsonText({ ...root, schemas: entries }));
}

/** The ids of the contracts of the edge `e_1`, in their order. */
export function idsOf(doc: ContractsFile): unknown[] {
  return (doc.edges.e_1 ?? []).map((contract) => (contract as { id?: unknown }).id);
}

/** The files as they lie, past the application. */
export function folder(inner: StorageAdapter, dir: string) {
  const at = (relativePath: string) => inner.join(dir, relativePath);
  const json = async (relativePath: string) =>
    JSON.parse(await inner.readText(at(relativePath))) as unknown;
  const names = async (relativePath: string) =>
    (await inner.list(at(relativePath))).map((entry) => entry.name);

  return {
    json,
    manifest: async () => (await json('project.json')) as Project['manifest'],
    nodes: async (relativePath = CONTRACTS_PATH_X.file) =>
      ((await json(relativePath)) as SchemaFile).nodes.map((node) => node.name),
    from: async (relativePath = CONTRACTS_PATH_X.file) =>
      ((await json(relativePath)) as SchemaFile).edges[0]?.from.node,
    contracts: async (relativePath = CONTRACTS_PATH_X.contracts) =>
      idsOf((await json(relativePath)) as ContractsFile),
    names,
    temps: async () =>
      [...(await names('')), ...(await names('schemas'))]
        .filter((name) => name.endsWith('.tmp'))
        .sort(),
    all: async () => {
      const out: Record<string, string> = {};
      const walk = async (path: string, prefix: string): Promise<void> => {
        for (const entry of await inner.list(path)) {
          if (entry.kind === 'dir') {
            await walk(inner.join(path, entry.name), `${prefix}${entry.name}/`);
          } else {
            out[prefix + entry.name] = await inner.readText(inner.join(path, entry.name));
          }
        }
      };

      await walk(dir, '');

      return out;
    },
  };
}

export const DIR = '/projects/p';

export interface ScreenOptions {
  autosave: boolean;
  disk?: TempDisk;
  dir?: string;
  /** The contracts view of X is entered, so its contracts can be edited. */
  shouldEnter?: boolean;
}

/** The screen of P without React: X is open. */
export async function openScreen({
  autosave,
  disk = new TempDisk(),
  dir = DIR,
  shouldEnter = true,
}: ScreenOptions) {
  const hasProject = await disk.inner.exists(disk.inner.join(dir, 'project.json'));

  if (!hasProject) {
    await putProject(disk.inner, dir);
  }

  const project = ok(await openProject(disk, dir));
  const settings = { autosave };
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage: disk,
    initial: project,
    isAutosaveOn: () => settings.autosave,
    onLeave,
  });

  session.start();
  await until(() => session.getSnapshot().session !== null);
  const open = () => session.getSnapshot().session!;

  expect(open().schemaId).toBe(project.manifest.schemas[0]!.id);

  if (shouldEnter) {
    await open().contracts.enter();
    expect(open().store.getState().contracts.kind).toBe('ready');
  }

  const dispatch = (command: unknown) =>
    expect(
      open()
        .store.getState()
        .dispatch(command as EditorCommand),
    ).toMatchObject({ ok: true });

  disk.log.length = 0;
  disk.events.length = 0;

  return {
    disk,
    dir,
    session,
    settings,
    onLeave,
    open,
    files: folder(disk.inner, dir),
    addNode: (name: string) =>
      dispatch({
        type: 'addNode',
        args: { id: `n_${name}`, type: 'service', name, position: { x: 900, y: 0 } },
      }),
    addContract: (id = 'C') =>
      dispatch({
        type: 'addContract',
        edgeId: 'e_1',
        contract: { id, form: 'http', method: 'GET', path: `/${id}` },
      }),
    reverse: () => dispatch({ type: 'reverseEdge', id: 'e_1' }),
    /** The screen has closed and P is opened in the same task. */
    closeAndOpen: () => {
      session.dispose();

      return watch(openProject(disk, dir), 'opened', disk);
    },
    reopen: () => watch(openProject(disk, dir), 'opened again', disk),
  };
}

export type Screen = Awaited<ReturnType<typeof openScreen>>;

/** X and its contracts as they are read out of the project that was opened. */
export async function readBack(disk: TempDisk, project: Project) {
  const schema = ok(await loadSchema(disk, project, CONTRACTS_PATH_X.id));
  const loaded = ok(await loadContracts({ adapter: disk, project }, CONTRACTS_PATH_X.id));

  return {
    nodes: schema.nodes.map((node) => node.name),
    from: schema.edges[0]!.from.node,
    contracts: loaded.kind === 'ours' ? idsOf(loaded.doc) : loaded.kind,
  };
}
