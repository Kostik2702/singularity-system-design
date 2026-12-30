// The screen of a project in a real folder whose contracts file has contracts of an edge that the open sheet does not
// have ("lying edge"). The files are put, read and compared past the application.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, vi } from 'vitest';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { SCHEMA_X, SCHEMA_Z, makeWorld, toJsonText } from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, waitUntil } from '@tests/editor/stale-project/stage';
import { Calls } from './room/calls';
import { filesOf, lossesOf } from './room/files';
import { handsOf, openRoom } from './room/window';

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

async function putFiles(world: World, options: RoomOptions) {
  const { sheet = ['e1'], note, file = BOTH } = options;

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
}

export async function createRoom(options: RoomOptions = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-893-')));

  roots.push(root);
  const disk = new NodeFsAdapter();
  const world = await makeWorld(disk, root, [SCHEMA_X, SCHEMA_Z]);

  await putFiles(world, options);
  const view = await openRoom({
    world,
    disk,
    calls: new Calls(),
    shown: [],
    isAutosaveOn: options.autosave ?? false,
  });
  const room = {
    world,
    calls: view.calls,
    shown: view.shown,
    dir: world.dir,
    get session() {
      return view.session;
    },
    ...handsOf(view),
    ...filesOf(view),
    ...lossesOf(view),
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

export { Calls, SCHEMA_X, CONTRACTS_PATH_X, SCHEMA_Z, waitUntil, vi };
