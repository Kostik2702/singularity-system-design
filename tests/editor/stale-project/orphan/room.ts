// The screen of a project in a real folder whose contracts file has contracts of an edge that the open sheet does not
// have ("lying edge"). The files are put, read and compared past the application.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, vi } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { StorageError } from '@/storage/errors';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { SCHEMA_X, SCHEMA_Z, makeWorld, toJsonText } from '@tests/storage/stale-project/support';
import type { Op } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, waitUntil } from '@tests/editor/stale-project/stage';

const roots: string[] = [];

export async function sweepRooms(): Promise<void> {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
}

export type Edges = Record<string, object[]>;
export function createCall(id: string, title = id): object {
  return {
    id,
    form: 'http',
    method: 'GET',
    path: `/${id}`,
    title,
    responsibility: { from: 'A' },
  };
}

/** `e1` is an edge of the open sheet, `e2` is not. */
export const BOTH: Edges = { e1: [createCall('c1')], e2: [createCall('c2')] };
export function fileOf(edges: Edges, schemaId = SCHEMA_X.id, extra: object = {}): string {
  return toJsonText({ formatVersion: 1, schemaId, edges, ...extra });
}

const ENDS: Record<string, [string, string]> = { e1: ['n_1', 'n_2'], e2: ['n_2', 'n_3'] };

export interface SheetOptions {
  /** The edge that leads to a note, which no edge may do. */
  note?: string;
  count?: number;
}

export function sheetOf(
  edges: readonly string[],
  id = SCHEMA_X.id,
  { note, count = 1 }: SheetOptions = {},
): string {
  const all = note === undefined ? edges : [...edges, note];
  const nodes = [
    { id: 'n_1', type: 'client', name: 'Web' },
    { id: 'n_2', type: 'service', name: 'Ledger' },
    { id: 'n_3', type: 'db', name: 'Books' },
  ];
  const places: Record<string, { x: number; y: number }> = {
    n_1: { x: 0, y: 0 },
    n_2: { x: 300, y: 0 },
    n_3: { x: 600, y: 0 },
  };

  if (note !== undefined) {
    nodes.push({ id: 'n_note', type: 'note', name: 'Remark' });
    places.n_note = { x: 0, y: 300 };
  }

  return toJsonText({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name: id === SCHEMA_X.id ? SCHEMA_X.name : 'other',
    nodes,
    edges: all.map((edgeId) => {
      const [from, to] = edgeId === note ? ['n_1', 'n_note'] : (ENDS[edgeId] ?? ['n_1', 'n_3']);
      const counted = count > 0 ? { contractCount: count } : {};

      return { id: edgeId, type: 'http', from: { node: from }, to: { node: to }, ...counted };
    }),
    layout: {
      nodes: places,
      edges: Object.fromEntries(all.map((edgeId) => [edgeId, { waypoints: [] }])),
    },
  });
}

/** The storage of the window: every call is numbered and logged, may fail and may be preceded by an act. */
export class Calls {
  log: string[] = [];
  /** Asked before every call; `true` makes it fail with `io`. */
  fails: ((entry: string, at: number) => boolean) | null = null;
  /** What the window wrote over or removed in the contracts files: the bytes that lay there. */
  over: Uint8Array[] = [];
  private acts: { entry: string; act: () => unknown }[] = [];

  /** Once, right before the next such call. */
  before(op: Op, file: string, act: () => unknown): void {
    this.acts.push({ entry: `${op} ${file}`, act });
  }
  /** The next such call fails, those after it do not. */
  failNext(op: Op, file: string): void {
    this.before(op, file, () => {
      throw new StorageError('io', `broken ${op} ${file}`, { path: file });
    });
  }
  wrap(inner: StorageAdapter, dir: string): StorageAdapter {
    return new Proxy(inner, {
      get: (target, key) => {
        const value = Reflect.get(target, key) as unknown;

        if (typeof value !== 'function') {
          return value;
        }

        const method = value as (...args: unknown[]) => unknown;

        if (key === 'join' || key === 'fileId') {
          return method.bind(target);
        }

        return async (file: string, ...rest: unknown[]) => {
          const name = file.startsWith(`${dir}/`) ? file.slice(dir.length + 1) : '.';
          const entry = `${String(key)} ${name.replace(/\d{8}T\d{6}Z(-\d+)?/, '<time>')}`;

          this.log.push(entry);
          const at = this.acts.findIndex((act) => act.entry === entry);

          if (at >= 0) {
            await this.acts.splice(at, 1)[0]!.act();
          }

          if (this.fails?.(entry, this.log.length)) {
            throw new StorageError('io', `broken ${entry}`, { path: file });
          }

          const isErasing = /^(writeText|remove) .*\.contracts\.json$/.test(entry);
          const lay = isErasing ? await inner.readBytes(file).catch(() => null) : null;
          const done: unknown = await method.call(target, file, ...rest);

          if (lay !== null) {
            this.over.push(lay);
          }

          return done;
        };
      },
    });
  }
}
export const BACKUP = 'schemas/x.contracts.<time>.bak.json';

export interface RoomOptions {
  /** The edges of the sheet on the disk. */
  sheet?: readonly string[];
  note?: string;
  /** The contracts file: edges, or its text; null - there is none, and the sheet counts no contracts. */
  file?: Edges | string | null;
  autosave?: boolean;
  /** Before the project is opened. */
  first?: (disk: {
    dir: string;
    put: (relativePath: string, content: string) => Promise<void>;
  }) => unknown;
}

export async function createRoom(options: RoomOptions = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-893-')));

  roots.push(root);
  const disk = new NodeFsAdapter();
  const world = await makeWorld(disk, root, [SCHEMA_X, SCHEMA_Z]);
  const { sheet = ['e1'], note, file = BOTH, autosave = false } = options;

  await world.put(
    SCHEMA_X.file,
    sheetOf(sheet, SCHEMA_X.id, { note, count: file === null ? 0 : 1 }),
  );

  if (file === null) {
    await world.remove(CONTRACTS_PATH_X);
  } else {
    await world.put(CONTRACTS_PATH_X, typeof file === 'string' ? file : fileOf(file));
  }

  await options.first?.({
    dir: world.dir,
    put: (relativePath, content) => world.put(relativePath, content),
  });

  const calls = new Calls();
  /** Every message shown, in order; the same one that stays is one. */
  const shown: { kind: string; path?: string; hasDropped?: boolean }[] = [];
  let isAutosaveOn = autosave;
  /** A window over the folder: opened again, it is a new session of the schema. */
  const start = async () => {
    const { project } = await world.open();
    const session = createProjectSession({
      storage: calls.wrap(disk, world.dir),
      initial: project,
      isAutosaveOn: () => isAutosaveOn,
      onLeave: () => {},
    });
    let last: unknown = null;

    session.subscribe(() => {
      const { notice } = session.getSnapshot();

      if (notice !== last && notice !== null) {
        shown.push(notice as never);
      }

      last = notice;
    });

    session.start();
    await waitUntil(() => expect(session.getSnapshot().session?.schemaId).toBe(SCHEMA_X.id));
    calls.log = [];

    return session;
  };

  let session = await start();
  const open = () => session.getSnapshot().session!;
  const editor = () => open().store.getState();
  const dispatch = (command: unknown) =>
    expect(editor().dispatch(command as never)).toMatchObject({ ok: true });
  const names = async () =>
    (await world.names())
      .filter((name) => name.endsWith('.bak.json'))
      .map((name) => `schemas/${name}`);
  const settled = () => waitUntil(() => expect(open().persistence.status).not.toBe('saving'));
  const room = {
    world,
    calls,
    shown,
    dir: world.dir,
    get session() {
      return session;
    },
    open,
    editor,
    dispatch,
    settled,
    autosave: (isOn: boolean) => {
      isAutosaveOn = isOn;
    },
    async restart() {
      session.dispose();
      session = await start();
    },
    enter: () => open().contracts.enter(),
    leave: () => open().contracts.leave(),
    phase: () => editor().contracts.kind,
    title: (value: string, edgeId = 'e1', contractId = 'c1') =>
      dispatch({ type: 'setContractValue', edgeId, contractId, path: ['title'], value }),
    remove: (id: string) => dispatch({ type: 'removeEdges', ids: [id] }),
    async save() {
      await open().persistence.save();
      await settled();
    },
    status: () => open().persistence.status,
    error: () =>
      (open().persistence.lastError as { projectError?: { code: string } } | null)?.projectError
        ?.code,
    notice: () => session.getSnapshot().notice as { kind: string; path?: string } | null,
    /** The bars about a copy, each once. */
    bars: () => shown.filter((notice) => notice.kind === 'contractsAside'),
    copyNames: names,
    /** The copies as text, byte for byte (latin-1). */
    copies: async () => {
      const snap = await world.snap();

      return (await names()).map((name) => snap[name]!);
    },
    disk: async (relativePath = CONTRACTS_PATH_X) => (await world.snap())[relativePath],
    /** The files with contracts of `id` that the window wrote over, with no copy of the same bytes beside them. */
    lost: async (id = 'e2') => {
      const kept = await room.copies();

      return calls.over
        .map((bytes) => Buffer.from(bytes))
        .filter((bytes) => {
          const content = bytes.toString('utf8').replace(/^\uFEFF/, '');

          // Not JSON: nobody can say whose contracts are there, so a copy is owed too
          if (!content.trimEnd().endsWith('}')) {
            return true;
          }

          const { edges } = JSON.parse(content) as { edges: Record<string, unknown[]> };

          return Object.hasOwn(edges, id) && edges[id]!.length > 0;
        })
        .map((bytes) => bytes.toString('latin1'))
        .filter((content) => !kept.includes(content));
    },
    /** The titles by edges in the contracts file on the disk; edges with no contract too. */
    titles: async (relativePath = CONTRACTS_PATH_X) => {
      const doc = JSON.parse(await world.get(relativePath)) as {
        edges: Record<string, { title: string }[]>;
      };

      return Object.fromEntries(
        Object.entries(doc.edges).map(([id, list]) => [id, list.map((contract) => contract.title)]),
      );
    },
    /** The calls that touch the contracts file or the copies, from entry `from` of the log. */
    onContractsPath: (from = 0) =>
      calls.log.slice(from).filter((call) => /contracts|^list schemas$/.test(call)),
  };

  return room;
}

export type Room = Awaited<ReturnType<typeof createRoom>>;

export function latin(content: string): string {
  return Buffer.from(content, 'utf8').toString('latin1');
}

export interface KeptCopy {
  was: string;
  titles: object;
  relativePath?: string;
}

/** One copy with the bytes of `was`, one bar with its path that says why, the file is `titles` alone. */
export async function expectKeptOnce(
  room: Room,
  { was, titles, relativePath = CONTRACTS_PATH_X }: KeptCopy,
): Promise<void> {
  expect(await room.copies()).toEqual([was]);
  expect(room.bars()).toEqual([
    {
      kind: 'contractsAside',
      path: room.world.path((await room.copyNames())[0]!),
      hasDropped: true,
    },
  ]);
  expect(await room.titles(relativePath)).toEqual(titles);
}

export { SCHEMA_X, CONTRACTS_PATH_X, SCHEMA_Z, waitUntil, vi };
