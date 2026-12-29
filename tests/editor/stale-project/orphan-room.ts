// SSD-893 (tester): the screen of a project in a real folder whose contracts file has contracts of an edge that the open
// sheet does not have ("lying edge" below). The files are put, read and compared past the application; what is expected
// comes from the scenarios of the ticket, never from the code under test.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, vi } from 'vitest';
import type { StorageAdapter } from '../../../src/common/types/storage/adapter';
import { StorageError } from '../../../src/storage/errors';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { NodeFsAdapter } from '../../storage/node-fs-adapter';
import { X, Z, makeWorld, text } from '../../storage/stale-project/support';
import type { Op } from '../../storage/stale-project/support';
import { XC, until } from './stage';

const roots: string[] = [];

export async function sweepRooms(): Promise<void> {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
}

export type Edges = Record<string, object[]>;
export const call = (id: string, title = id): object => ({
  id,
  form: 'http',
  method: 'GET',
  path: `/${id}`,
  title,
  responsibility: { from: 'A' },
});
/** `e1` is an edge of the open sheet, `e2` is not. */
export const BOTH: Edges = { e1: [call('c1')], e2: [call('c2')] };
export const fileOf = (edges: Edges, schemaId = X.id, extra: object = {}): string =>
  text({ formatVersion: 1, schemaId, edges, ...extra });

const ENDS: Record<string, [string, string]> = { e1: ['n_1', 'n_2'], e2: ['n_2', 'n_3'] };

/** A sheet with these edges; `note` leads to a note, which no edge may do. */
export function sheetOf(edges: readonly string[], id = X.id, note?: string, count = 1): string {
  const all = note === undefined ? edges : [...edges, note];

  return text({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name: id === X.id ? X.name : 'other',
    nodes: [
      { id: 'n_1', type: 'client', name: 'Web' },
      { id: 'n_2', type: 'service', name: 'Ledger' },
      { id: 'n_3', type: 'db', name: 'Books' },
      ...(note === undefined ? [] : [{ id: 'n_note', type: 'note', name: 'Remark' }]),
    ],
    edges: all.map((e) => {
      const [from, to] = e === note ? ['n_1', 'n_note'] : (ENDS[e] ?? ['n_1', 'n_3']);
      const counted = count > 0 ? { contractCount: count } : {};

      return { id: e, type: 'http', from: { node: from }, to: { node: to }, ...counted };
    }),
    layout: {
      nodes: {
        n_1: { x: 0, y: 0 },
        n_2: { x: 300, y: 0 },
        n_3: { x: 600, y: 0 },
        ...(note === undefined ? {} : { n_note: { x: 0, y: 300 } }),
      },
      edges: Object.fromEntries(all.map((e) => [e, { waypoints: [] }])),
    },
  });
}

/** The storage of the window: every call is numbered and logged, may fail and may be preceded by an act. */
export class Calls {
  log: string[] = [];
  /** Asked before every call; `true` makes it fail with `io`. */
  fails: ((entry: string, n: number) => boolean) | null = null;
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
          const at = this.acts.findIndex((a) => a.entry === entry);

          if (at >= 0) {
            await this.acts.splice(at, 1)[0]!.act();
          }

          if (this.fails?.(entry, this.log.length)) {
            throw new StorageError('io', `broken ${entry}`, { path: file });
          }

          const erases = /^(writeText|remove) .*\.contracts\.json$/.test(entry);
          const lay = erases ? await inner.readBytes(file).catch(() => null) : null;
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
export const BAK = 'schemas/x.contracts.<time>.bak.json';

export interface RoomOptions {
  /** The edges of the sheet on the disk. */
  sheet?: readonly string[];
  note?: string;
  /** The contracts file: edges, or its text; null - there is none, and the sheet counts no contracts. */
  file?: Edges | string | null;
  autosave?: boolean;
  /** Before the project is opened. */
  first?: (r: { dir: string; put: (rel: string, content: string) => Promise<void> }) => unknown;
}

export async function room(options: RoomOptions = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-893-')));

  roots.push(root);
  const disk = new NodeFsAdapter();
  const w = await makeWorld(disk, root, [X, Z]);
  const { sheet = ['e1'], note, file = BOTH, autosave = false } = options;

  await w.put(X.file, sheetOf(sheet, X.id, note, file === null ? 0 : 1));

  if (file === null) {
    await w.remove(XC);
  } else {
    await w.put(XC, typeof file === 'string' ? file : fileOf(file));
  }

  await options.first?.({ dir: w.dir, put: (rel, content) => w.put(rel, content) });

  const calls = new Calls();
  /** Every message shown, in order; the same one that stays is one. */
  const shown: { kind: string; path?: string; dropped?: boolean }[] = [];
  let auto = autosave;
  /** A window over the folder: opened again, it is a new session of the schema. */
  const start = async () => {
    const { project } = await w.open();
    const session = createProjectSession({
      storage: calls.wrap(disk, w.dir),
      initial: project,
      getAutosave: () => auto,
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
    await until(() => expect(session.getSnapshot().session?.schemaId).toBe(X.id));
    calls.log = [];

    return session;
  };

  let session = await start();
  const open = () => session.getSnapshot().session!;
  const editor = () => open().store.getState();
  const dispatch = (command: unknown) =>
    expect(editor().dispatch(command as never)).toMatchObject({ ok: true });
  const names = async () =>
    (await w.names()).filter((name) => name.endsWith('.bak.json')).map((n) => `schemas/${n}`);
  const settled = () => until(() => expect(open().persistence.status).not.toBe('saving'));
  const r = {
    w,
    calls,
    shown,
    dir: w.dir,
    get session() {
      return session;
    },
    open,
    editor,
    dispatch,
    settled,
    autosave: (on: boolean) => {
      auto = on;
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
    bars: () => shown.filter((n) => n.kind === 'contractsAside'),
    copyNames: names,
    /** The copies as text, byte for byte (latin-1). */
    copies: async () => {
      const snap = await w.snap();

      return (await names()).map((n) => snap[n]!);
    },
    disk: async (rel = XC) => (await w.snap())[rel],
    /** The files with contracts of `id` that the window wrote over, with no copy of the same bytes beside them. */
    lost: async (id = 'e2') => {
      const kept = await r.copies();

      return calls.over
        .map((bytes) => Buffer.from(bytes))
        .filter((bytes) => {
          const content = bytes.toString('utf8').replace(/^\uFEFF/, '');

          // not JSON: nobody can say whose contracts are there, so a copy is owed too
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
    titles: async (rel = XC) => {
      const doc = JSON.parse(await w.get(rel)) as { edges: Record<string, { title: string }[]> };

      return Object.fromEntries(
        Object.entries(doc.edges).map(([id, list]) => [id, list.map((c) => c.title)]),
      );
    },
    /** The calls that touch the contracts file or the copies, from entry `from` of the log. */
    onC: (from = 0) => calls.log.slice(from).filter((c) => /contracts|^list schemas$/.test(c)),
  };

  return r;
}

export type Room = Awaited<ReturnType<typeof room>>;

export const latin = (content: string): string => Buffer.from(content, 'utf8').toString('latin1');
/** One copy with the bytes of `was`, one bar with its path that says why, the file is `titles` alone. */
export async function keptOnce(r: Room, was: string, titles: object, rel = XC): Promise<void> {
  expect(await r.copies()).toEqual([was]);
  expect(r.bars()).toEqual([
    { kind: 'contractsAside', path: r.w.path((await r.copyNames())[0]!), dropped: true },
  ]);
  expect(await r.titles(rel)).toEqual(titles);
}

export { X, XC, Z, until, vi };
