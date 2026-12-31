// A window over a real folder where another program lays a file that is not this diagram's in place of its sheet or of
// its contracts. The codes, the paths and the files are typed from the requirement, not taken from the application.
import { expect } from 'vitest';
import {
  CONTRACTS_PATH_X,
  OWN,
  SCHEMA_X,
  SCHEMA_Z,
  cleanUp,
  createCall,
  createRoom,
  enterRoom,
  fileOf,
  latin,
  reverse,
  sheetOf,
  sourceOfEdge,
} from '@tests/editor/contracts-outside/support';
import type { Room, RoomOptions } from '@tests/editor/contracts-outside/support';
import {
  MANIFEST,
  OTHER_CONTRACTS,
  OWN_CONTRACTS,
  SHEET,
  dropEntry,
  guardedWindow,
  errorOf,
  nameNode,
  question,
  shownNames,
  waitUntil,
  writtenNames,
} from '@tests/editor/sheet-over-contracts/support';

export {
  CONTRACTS_PATH_X,
  MANIFEST,
  OTHER_CONTRACTS,
  OWN,
  OWN_CONTRACTS,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  cleanUp,
  createCall,
  createRoom,
  dropEntry,
  enterRoom,
  fileOf,
  guardedWindow,
  latin,
  nameNode,
  question,
  reverse,
  shownNames,
  sourceOfEdge,
  waitUntil,
  writtenNames,
};
export type { Room, RoomOptions };

export const OTHER_SHEET = sheetOf(['e1'], 'sch_other');
export const NEWER_SHEET = sheetOf(['e1']).replace('"formatVersion": 1', '"formatVersion": 2');
export const NEWER_CONTRACTS = OWN_CONTRACTS.replace('"formatVersion": 1', '"formatVersion": 2');
/** The diagram X as git brings it: another name of a node. */
export const GIT_SHEET = sheetOf(['e1']).replace('"Web"', '"From git"');
export const GIT_CONTRACTS = fileOf({ e1: [createCall('c1', 'from git')] });
export const MERGE_MARKS = '<<<<<<< HEAD\n{}\n=======\n{"a":1}\n>>>>>>> theirs\n';
export const NAMES = ['Web', 'Ledger', 'Books'];

export type EditedPart = 'sheet' | 'contracts';

export const PLACES: Record<EditedPart, string> = { sheet: SHEET, contracts: CONTRACTS_PATH_X };

export function undo(room: Room): void {
  room.editor().undo();
}

export function redo(room: Room): void {
  room.editor().redo();
}

export function editPart(room: Room, part: EditedPart, value = 'mine'): void {
  if (part === 'sheet') {
    nameNode(room, value);
  } else {
    room.title(value);
  }
}

/** The files as they lie, `null` for one that is not there. */
export async function lay(room: Room, files: Record<string, string | null>): Promise<void> {
  for (const [file, content] of Object.entries(files)) {
    if (content === null) {
      await room.world.remove(file);
    } else {
      await room.world.put(file, content);
    }
  }
}

export interface Refusal {
  part: EditedPart;
  /** What another program lays before the save. */
  files: Record<string, string | null>;
  autosave?: boolean;
  room?: Room;
}

/** The edit of the part is refused by "Save", then undone. */
export async function refuseThenUndo({ part, files, ...rest }: Refusal): Promise<Room> {
  const room = rest.room ?? (await enterRoom());

  await lay(room, files);
  editPart(room, part);
  await room.save();
  expect(room.status(), 'the edit is refused').toBe('error');
  undo(room);
  room.calls.log = [];

  return room;
}

/** What the person sees below the sheet and in the red bar. */
export function toldBy(room: Room) {
  // The bar names the refusal of the sheet when both parts are refused
  const error = errorOf(room.open().persistence.failure?.error);

  return {
    status: room.status(),
    code: error?.code,
    path: typeof error?.path === 'string' ? error.path.replace(`${room.dir}/`, '') : undefined,
    isUnsaved: room.open().persistence.hasUnsavedChanges(),
  };
}

export const SAVED = { status: 'saved', code: undefined, path: undefined, isUnsaved: false };

export function refusedWith(code: string, path: string) {
  return { status: 'error', code, path, isUnsaved: true };
}

export function writesIn(room: Room): string[] {
  return room.calls.log.filter((call) => /^(write|remove|mkdir)/.test(call));
}

export function shownTitles(room: Room, edgeId = 'e1'): string[] {
  const { contracts } = room.editor();

  if (contracts.kind !== 'ready') {
    return [contracts.kind];
  }

  const list = (contracts.doc.edges[edgeId] ?? []) as { title: string }[];

  return list.map((contract) => contract.title);
}

/** The closing of the window asks nothing and goes through. */
export async function expectClosesQuietly(room: Room, autosave = false): Promise<void> {
  const guarded = guardedWindow(room.session, { autosave });
  const request = guarded.closeWindow();

  await waitUntil(() => expect(request.state).not.toBe('deciding'));
  expect({ state: request.state, asked: guarded.windowAsked }).toEqual({
    state: 'closed',
    asked: [],
  });
}

/** The closing of the window asks, and "Cancel" keeps it open. */
export async function expectAsksToClose(room: Room, autosave = false): Promise<void> {
  const guarded = guardedWindow(room.session, { autosave });
  const request = guarded.closeWindow();

  await waitUntil(() => expect(guarded.window()).toBe('unsaved'));
  guarded.guard.answer('cancel');
  await waitUntil(() => expect(request.state).toBe('stays'));
}

/** `project.json` gives the path of the contracts of X to another diagram. */
export async function giveContractsPath(room: Room): Promise<void> {
  await room.world.edit((all) => [
    ...all,
    { ...all[0], id: 'sch_taker', name: 'taker', file: CONTRACTS_PATH_X } as (typeof all)[number],
  ]);
}
