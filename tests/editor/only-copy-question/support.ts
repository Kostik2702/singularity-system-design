// What both questions name over a real folder: the diagram, its contracts, or the changes as before.
import { expect } from 'vitest';
import {
  CONTRACTS_PATH_X,
  MANIFEST,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  PLACES,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  editPart,
  enterRoom,
  guardedWindow,
  lay,
  question,
  refuseThenUndo,
  undo,
  waitUntil,
} from '@tests/editor/undo-after-refusal/support';
import type { EditedPart, Room } from '@tests/editor/undo-after-refusal/support';

export type Named = 'schema' | 'contracts' | 'contracts_with_sheet_edit' | 'changes';
export type MakeRoom = () => Promise<Room>;

export const BOTH_FOREIGN = { [SHEET]: OTHER_SHEET, [CONTRACTS_PATH_X]: OTHER_CONTRACTS };

interface Asking {
  autosave?: boolean;
  /** To the projects instead of the diagram Z. */
  isToProjects?: boolean;
}

/** The person goes away, and the question comes up. */
export async function goAway(room: Room, { isToProjects = false }: Asking = {}): Promise<void> {
  if (isToProjects) {
    room.session.leave();
  } else {
    room.session.select(SCHEMA_Z.id);
  }

  await waitUntil(() => expect(question(room)).not.toBeNull());
}

export function namedOnLeave(room: Room): Named {
  return question(room)?.windowOnlyPart ?? 'changes';
}

export async function cancelLeave(room: Room): Promise<void> {
  room.session.answerLeave('cancel');
  await waitUntil(() => expect(question(room)).toBeNull());
}

/** The window is being closed, and its question is open. */
export async function askToClose(room: Room, { autosave = false }: Asking = {}) {
  const guarded = guardedWindow(room.session, { autosave });
  const request = guarded.closeWindow();

  await waitUntil(() => expect(guarded.window()).toBe('unsaved'));

  return {
    ...guarded,
    request,
    named: (): Named => guarded.guard.getState().windowOnlyPart ?? 'changes',
  };
}

/** Leaving, "Cancel", closing the window, "Cancel": what each question names. */
export async function askBoth(room: Room, asking: Asking = {}) {
  await goAway(room, asking);
  const leave = namedOnLeave(room);
  const isHalfOnLeave = question(room)?.hasHalfSavedLink ?? false;

  await cancelLeave(room);
  const closing = await askToClose(room, asking);
  const close = closing.named();
  const isHalfOnClose = closing.guard.getState().hasHalfSavedLink ?? false;

  closing.guard.answer('cancel');
  await waitUntil(() => expect(closing.request.state).toBe('stays'));

  return { leave, close, isHalf: isHalfOnLeave && isHalfOnClose };
}

export function bothName(named: Named) {
  return { leave: named, close: named, isHalf: false };
}

/** The words of the changes and the line about half of a reversal, in both questions. */
export const BOTH_NAME_HALF = { ...bothName('changes'), isHalf: true };

/** `project.json` or another file of the project cannot be written, once. */
export function failWrite(room: Room, file = MANIFEST): void {
  room.calls.failNext('writeText', file);
}

export async function editAndSave(room: Room, part: EditedPart): Promise<void> {
  editPart(room, part);
  await room.save();
  expect(room.status(), 'the save is refused').toBe('error');
}

/** Both parts are refused by files of somebody else, both edits are undone. */
export async function refuseBoth(): Promise<Room> {
  const room = await enterRoom();

  await lay(room, BOTH_FOREIGN);
  editPart(room, 'sheet');
  await editAndSave(room, 'contracts');
  undo(room);
  undo(room);
  // The contracts are told foreign only by a write of their own
  await room.save();

  return room;
}

export function refuseSheet(): Promise<Room> {
  return refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET } });
}

export function refuseContracts(): Promise<Room> {
  return refuseThenUndo({ part: 'contracts', files: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS } });
}

/** The entry of the diagram is dropped past the application, with the named files. */
export async function takeOut(room: Room, files: string[]): Promise<void> {
  await room.world.edit((all) => all.filter(({ id }) => id !== SCHEMA_X.id));
  await lay(room, Object.fromEntries(files.map((file) => [file, null])));
}

/**
 * The entry of the diagram is dropped with the named files, and the window learns of it: a rename of Z meets a disk
 * that refuses the manifest, so it brings nothing back.
 */
export async function loseKnown(room: Room, files: string[]): Promise<void> {
  await takeOut(room, files);
  failWrite(room);
  expect(await room.session.rename(SCHEMA_Z.id, 'other name')).toMatchObject({ ok: false });
  expect([...room.session.getSnapshot().removed]).toEqual([SCHEMA_X.id]);
  expect(room.status(), 'no edit in the window').toBe('saved');
}

/** The window knows that the diagram was taken out; its files lie again, only the record is missing. */
export async function loseRecordOnly(room: Room): Promise<void> {
  const own = await room.world.get(SHEET);

  await loseKnown(room, [SHEET]);
  await lay(room, { [SHEET]: own });
}

/** The button "Save the diagram" of the bar, refused. */
export async function saveLostRefused(room: Room): Promise<void> {
  room.session.saveLost();
  await room.settled();
  await waitUntil(() => expect(room.status()).toBe('error'));
}

/** The contracts are refused by somebody else's in their place, and the sheet has an edit that is not saved. */
export async function refuseContractsEditSheet(): Promise<Room> {
  const room = await refuseContracts();

  editPart(room, 'sheet', 'left');

  return room;
}

/** A foreign file is refused, then taken away: the part is written, its stamp is refused by the disk. */
export async function mendWithoutStamp(part: EditedPart): Promise<Room> {
  const room = part === 'sheet' ? await refuseSheet() : await refuseContracts();

  await lay(room, { [PLACES[part]]: null });
  failWrite(room, MANIFEST);
  await room.save();
  expect(room.status()).toBe('error');
  expect(await room.disk(PLACES[part])).toBeDefined();

  return room;
}
