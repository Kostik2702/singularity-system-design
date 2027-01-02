// A window over a real folder whose contracts file another program changes. The words of the bars and the calls are
// typed from the requirement, not taken from the application.
import { promises as fs, renameSync, writeFileSync } from 'node:fs';
import { expect, vi } from 'vitest';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { StorageError } from '@/storage/errors';
import {
  CONTRACTS_PATH_X,
  SCHEMA_X,
  SCHEMA_Z,
  createCall,
  createRoom,
  fileOf,
  latin,
  sheetOf,
  sweepRooms,
} from '@tests/editor/stale-project/orphan/room';
import type { Edges, Room, RoomOptions } from '@tests/editor/stale-project/orphan/room';

export { CONTRACTS_PATH_X, SCHEMA_X, SCHEMA_Z, createCall, createRoom, fileOf, latin, sheetOf };
export type { Edges, Room, RoomOptions };

export const OWN: Edges = { e1: [createCall('c1')] };
export const WITH_ORPHAN: Edges = { ...OWN, e2: [createCall('c2')] };
export const COPY_PATH = 'schemas/x.contracts.<time>.bak.json';

/** The file of X another program wrote: the same edge, another contract. */
export function theirs(mark = 'theirs'): string {
  return fileOf({ e1: [createCall('c1', mark)] });
}

/** The entry over a file of a diagram that is gone: the sheet counts no contracts. */
export function overRemnant(file: string): RoomOptions {
  const sheet = sheetOf(['e1'], SCHEMA_X.id, { count: 0 });

  return { file, first: ({ put }) => put(SCHEMA_X.file, sheet) };
}

export const NEWER = '{"formatVersion":2,"schemaId":"whatever","edges":{}}';
export const CONFLICT = '<<<<<<< HEAD\n{}\n=======\n{"a":1}\n>>>>>>> theirs\n';

export async function cleanUp(): Promise<void> {
  vi.restoreAllMocks();
  await sweepRooms();
}

/** The contracts of X are read, nothing is edited. */
export async function enterRoom(options: RoomOptions = {}): Promise<Room> {
  const room = await createRoom({ file: OWN, ...options });

  await room.enter();
  expect(room.phase()).toBe('ready');
  room.calls.log = [];

  return room;
}

export function putTheirs(room: Room, content = theirs()): Promise<void> {
  return room.world.put(CONTRACTS_PATH_X, content);
}

/** Past the application and at once: nothing comes between it and the call it stands before. */
export function putNow(room: Room, content: string): void {
  const place = room.world.path(CONTRACTS_PATH_X);

  writeFileSync(`${place}.tmp`, content);
  renameSync(`${place}.tmp`, place);
}

/** Replaces the text of the file past the application. */
export async function rewrite(room: Room, change: (text: string) => string): Promise<void> {
  const text = await room.world.get(CONTRACTS_PATH_X);

  await putTheirs(room, change(text));
}

/** Lays the only copy in the place of the contracts file. */
export async function putCopyBack(room: Room): Promise<void> {
  const [copy = 'no copy'] = await room.copyNames();

  await room.world.move(copy, CONTRACTS_PATH_X);
}

export function addContract(room: Room, title = 'mine', id = 'c1'): void {
  room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall(id, title) });
}

export async function saveTitle(room: Room, title: string): Promise<void> {
  room.title(title);
  await room.save();
}

const WORDS: Record<string, string> = {
  [`fileMark ${CONTRACTS_PATH_X}`]: 'mark',
  [`readText ${CONTRACTS_PATH_X}`]: 'read',
  [`readBytes ${CONTRACTS_PATH_X}`]: 'read',
  [`writeText ${CONTRACTS_PATH_X}`]: 'write',
  'list schemas': 'list',
  [`writeBytes ${COPY_PATH}`]: 'copy',
  [`readBytes ${COPY_PATH}`]: 'read-copy',
};

/** Every call about the contracts file since the last time it was asked, in order. */
export function takeJournal(room: Room): string {
  const calls = room.onContractsPath().map((call) => WORDS[call] ?? call);

  room.calls.log = [];

  return calls.join(' ');
}

interface ShownBar {
  path?: string;
  hasDropped?: boolean;
  isChanged?: boolean;
  hasRepeatedKey?: boolean;
  other?: 'unknown' | { owner: string };
}

/** Why the bar says the copy was made. */
function reasonOf({ hasDropped, isChanged, hasRepeatedKey, other }: ShownBar): string {
  if (other === 'unknown') {
    return 'other file';
  }

  if (other !== undefined) {
    return `of ${other.owner}`;
  }

  if (hasRepeatedKey) {
    return 'repeated key';
  }

  if (hasDropped) {
    return 'dropped edges';
  }

  return isChanged ? 'changed' : 'appeared';
}

/** The copies by their names, what the bars say, and which copy each of them names. */
export async function seenOf(room: Room) {
  const files = await room.world.snap();
  // `-2` of a name taken in the same second comes after the name itself
  const names = (await room.copyNames()).sort((one, two) =>
    one.replace('.bak.json', '').localeCompare(two.replace('.bak.json', '')),
  );
  const copies = names.map((name) => files[name] ?? 'no file');
  const bars = room.bars() as ShownBar[];

  return {
    copies,
    bars: bars.map(reasonOf),
    named: bars.map((bar) => copies[names.findIndex((name) => room.world.path(name) === bar.path)]),
  };
}

/** One bar for every copy, in the order they were made. */
export async function expectCopies(
  room: Room,
  { files, reasons, title }: { files: string[]; reasons: string[]; title: string },
): Promise<void> {
  const copies = files.map((file) => latin(file));

  expect(await seenOf(room)).toEqual({ copies, bars: reasons, named: copies });
  expect(room.status()).toBe('saved');
  expect((await room.titles()).e1).toEqual([title]);
}

export function expectQuiet(room: Room, title: string): Promise<void> {
  return expectCopies(room, { files: [], reasons: [], title });
}

/** The mark of the contracts file is `answer` from now on. */
export function answerMark(answer: () => string | null): void {
  vi.spyOn(NodeFsAdapter.prototype, 'fileMark').mockImplementation(() => Promise.resolve(answer()));
}

/** Once, in the task in which the storage answers about a mark. */
export function afterNextMark(act: () => void): void {
  const { fileMark } = NodeFsAdapter.prototype;
  const spy = vi.spyOn(NodeFsAdapter.prototype, 'fileMark');

  spy.mockImplementation(async function mark(this: NodeFsAdapter, path) {
    const answer = await fileMark.call(this, path);

    spy.mockRestore();
    act();

    return answer;
  });
}

export function breakMark(): void {
  vi.spyOn(NodeFsAdapter.prototype, 'fileMark').mockRejectedValue(new Error('no mark'));
}

/** The next write of the contracts lands and answers with an error. */
export function landWithError(room: Room): void {
  const { writeText } = NodeFsAdapter.prototype;
  const spy = vi.spyOn(NodeFsAdapter.prototype, 'writeText');

  spy.mockImplementation(async function write(this: NodeFsAdapter, path, text) {
    await writeText.call(this, path, text);

    if (path === room.world.path(CONTRACTS_PATH_X)) {
      spy.mockRestore();

      throw new StorageError('io', 'landed, no answer', { path });
    }
  });
}

/** The same bytes under a time of their own. */
export async function touch(room: Room): Promise<void> {
  const time = new Date(2030, 1, 1);

  await fs.utimes(room.world.path(CONTRACTS_PATH_X), time, time);
}

/** The edge is turned round the way the button does it: the contracts are loaded first. */
export async function reverse(room: Room): Promise<void> {
  await room.open().contracts.withContracts(() => room.dispatch({ type: 'reverseEdge', id: 'e1' }));
}

export async function sourceOfEdge(room: Room): Promise<string> {
  const sheet = JSON.parse(await room.world.get(SCHEMA_X.file)) as {
    edges: { id: string; from: { node: string } }[];
  };

  return sheet.edges.find((edge) => edge.id === 'e1')?.from.node ?? 'no edge';
}
