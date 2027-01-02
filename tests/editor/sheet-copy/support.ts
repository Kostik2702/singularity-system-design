// A window over a real folder whose sheet another program changes. What the person sees is read from the session: the
// bar with its words, the status, the question; the files are put and read past the application.
import type { TFunction } from 'i18next';
import { expect, vi } from 'vitest';
import type {
  ContractsAsideNotice,
  SheetAsideNotice,
} from '@/common/types/features/editor/screen/screen-notices';
import { i18n, initI18n } from '@/i18n';
import { noticeText } from '@/features/editor/screen/errors';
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
  waitUntil,
} from '@tests/editor/stale-project/orphan/room';
import type { Edges, Room, RoomOptions } from '@tests/editor/stale-project/orphan/room';

export { CONTRACTS_PATH_X, SCHEMA_X, SCHEMA_Z, createCall, fileOf, latin, sheetOf, waitUntil };

export const SHEET = SCHEMA_X.file;
export const COPY_OF_SHEET = 'schemas/x.<time>.bak.json';
export const MANIFEST = 'project.json';

const OWN: Edges = { e1: [createCall('c1')] };
const COPY_NAME = /^schemas\/x\.(\d{8}T\d{6}Z(?:-\d+)?)\.bak\.json$/;

/** The text the sheet is opened with. */
export const OPENED = sheetOf(['e1']);

export interface SheetText {
  formatVersion: number;
  id: string;
  name: string;
  nodes: { id: string; type: string; name: string }[];
  edges: { id: string; from: { node: string }; to: { node: string } }[];
  layout: { nodes: Record<string, { x: number; y: number }> };
}

/** The sheet as another program wrote it: a node moved, one added, a field of its own, a BOM and CRLF. */
export function foreign(mark = 'theirs'): string {
  const sheet = JSON.parse(OPENED) as SheetText;
  const nodes = [...sheet.nodes, { id: `n_${mark}`, type: 'cache', name: mark }];
  const places = {
    ...sheet.layout.nodes,
    n_2: { x: 444, y: 40 },
    [`n_${mark}`]: { x: 90, y: 400 },
  };
  const changed = { ...sheet, 'x-team': mark, nodes, layout: { ...sheet.layout, nodes: places } };

  return `\uFEFF${JSON.stringify(changed, null, 2).replaceAll('\n', '\r\n')}\r\n`;
}

/** Every bar of the sheet that was shown, in order; the same one that stays is one. */
function watchBars(room: Room): SheetAsideNotice[] {
  const shown: SheetAsideNotice[] = [];
  let last: SheetAsideNotice | null = null;

  room.session.subscribe(() => {
    const { sheetAside } = room.session.getSnapshot();

    if (sheetAside && sheetAside !== last) {
      shown.push(sheetAside);
    }

    last = sheetAside;
  });

  return shown;
}

export async function openSheetRoom(options: RoomOptions = {}) {
  await initI18n('en');
  const room = await createRoom({ file: OWN, ...options });

  return Object.assign(room, { sheetBars: watchBars(room) });
}

export type SheetRoom = Awaited<ReturnType<typeof openSheetRoom>>;

export async function cleanUp(): Promise<void> {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await sweepRooms();
}

/** The project is left and opened again: a new window over the same folder. */
export async function openAgain(room: SheetRoom): Promise<void> {
  await room.restart();
  room.sheetBars = watchBars(room);
}

export function putSheet(room: SheetRoom, content = foreign()): Promise<void> {
  return room.world.put(SHEET, content);
}

/** An edit of the person that is seen in the file. */
export function move(room: SheetRoom, x: number): void {
  room.dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x, y: 7 }] });
}

export async function saveMove(room: SheetRoom, x: number): Promise<void> {
  move(room, x);
  await room.save();
}

export async function sheetOnDisk(room: SheetRoom, file = SHEET): Promise<SheetText> {
  return JSON.parse(await room.world.get(file)) as SheetText;
}

/** Where the node the person moves lies on the disk. */
export async function placeOnDisk(room: SheetRoom, file = SHEET): Promise<number | undefined> {
  return (await sheetOnDisk(room, file)).layout.nodes.n_1?.x;
}

/** The names of the copies of the sheet, in the order they were made; those of the contracts are not among them. */
export async function sheetCopyNames(room: SheetRoom): Promise<string[]> {
  const names = (await room.copyNames()).filter((name) => COPY_NAME.test(name));

  return names.sort((one, two) =>
    one.replace('.bak.json', '').localeCompare(two.replace('.bak.json', '')),
  );
}

/** The copies of the sheet byte for byte (latin-1). */
export async function sheetCopies(room: SheetRoom): Promise<string[]> {
  const files = await room.world.snap();

  return (await sheetCopyNames(room)).map((name) => files[name] ?? 'no file');
}

export function barNow(room: SheetRoom): SheetAsideNotice | null {
  return room.session.getSnapshot().sheetAside;
}

export function barText(notice: SheetAsideNotice | ContractsAsideNotice): string {
  return noticeText(i18n.t as TFunction, notice);
}

type Reason = 'changed' | 'repeated';

/** The words of the accepted picture, typed by hand. */
function wordsOf(reason: Reason, name: string, path: string): string {
  return reason === 'changed'
    ? `The file of diagram “${name}” was changed outside the app while the diagram was open. The changed file has been kept next to it as ${path}; the diagram from the app was saved.`
    : `The file of diagram “${name}” had the same entry more than once, and the app read only the last one. The previous file has been kept next to it as ${path}; the diagram from the app was saved.`;
}

export interface ExpectedCopies {
  /** What lies in the copies, in the order they were made. */
  files: readonly string[];
  /** The reasons of all the bars shown; a bar for every copy that is changed, when not given. */
  reasons?: readonly Reason[];
  name?: string;
  /** Where the node of the person lies in the file. */
  place?: number;
}

/** The copies hold these very bytes, and every bar said the name, the reason and the full path of its copy. */
export async function expectSheetCopies(room: SheetRoom, expected: ExpectedCopies): Promise<void> {
  const { files, reasons = files.map(() => 'changed' as const), name = 'x', place } = expected;
  const names = await sheetCopyNames(room);
  const shownFor = names.slice(names.length - reasons.length);

  expect({
    copies: await sheetCopies(room),
    bars: room.sheetBars.map((bar) => barText(bar)),
  }).toEqual({
    copies: files.map(latin),
    bars: reasons.map((reason, i) =>
      wordsOf(reason, name, room.world.path(shownFor[i] ?? 'no copy')),
    ),
  });

  if (place !== undefined) {
    expect({ place: await placeOnDisk(room), status: room.status() }).toEqual({
      place,
      status: 'saved',
    });
  }
}

export function expectNoCopies(room: SheetRoom, place?: number): Promise<void> {
  return expectSheetCopies(room, { files: [], place });
}

/** Stops the next such call until `go`; `reached` settles when the window has come to it. */
export function park(room: SheetRoom, op: 'writeText' | 'readText' | 'writeBytes', file: string) {
  let arrive = () => {};
  let open = () => {};
  const reached = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  room.calls.before(op, file, async () => {
    arrive();
    await opened;
  });

  return { reached, go: () => open() };
}

/** X is taken out of the project by another program, with its files or the entry alone, and the window learns it. */
export async function loseX(room: SheetRoom, { hasFiles }: { hasFiles: boolean }): Promise<void> {
  await room.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));

  if (!hasFiles) {
    await room.world.remove(SHEET);
    await room.world.remove(CONTRACTS_PATH_X);
  }

  expect(await room.session.rename(SCHEMA_Z.id, 'Z two')).toEqual({ ok: true });
}

export function listX(room: SheetRoom): Promise<void> {
  return room.world.edit((all) => [
    { id: SCHEMA_X.id, file: SHEET, name: SCHEMA_X.name },
    ...all.filter((entry) => entry.id !== SCHEMA_X.id),
  ]);
}

export async function goTo(room: SheetRoom, id: string): Promise<void> {
  room.session.select(id);
  await waitUntil(() => expect(room.open().schemaId).toBe(id));
  await waitUntil(() => expect(room.session.getSnapshot().isBusy).toBe(false));
}

/** The question before the schema is left. */
export function question(room: SheetRoom) {
  return room.session.getSnapshot().leaveQuestion;
}

export async function nameInList(room: SheetRoom): Promise<string | undefined> {
  return (await room.world.entries()).find((entry) => entry.id === SCHEMA_X.id)?.name;
}

/** The edge is turned round the way the button does it: the contracts are loaded first. */
export async function reverse(room: SheetRoom): Promise<void> {
  await room.open().contracts.withContracts(() => room.dispatch({ type: 'reverseEdge', id: 'e1' }));
}

export async function sourceOnDisk(room: SheetRoom): Promise<string | undefined> {
  return (await sheetOnDisk(room)).edges.find((edge) => edge.id === 'e1')?.from.node;
}
