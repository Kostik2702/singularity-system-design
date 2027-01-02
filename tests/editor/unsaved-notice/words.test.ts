// The bar over the sheet after a refused "Save" names what is not on disk, and is told anew when a write ends.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initI18n } from '@/i18n';
import {
  CONTRACTS_PATH_X,
  MANIFEST,
  NEWER_CONTRACTS,
  OTHER_SHEET,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  cleanUp,
  createCall,
  editPart,
  enterRoom,
  lay,
  nameNode,
  question,
  redo,
  shownTitles,
  undo,
  waitUntil,
  writtenNames,
} from '@tests/editor/undo-after-refusal/support';
import type { Room } from '@tests/editor/undo-after-refusal/support';
import {
  BOTH_FOREIGN,
  failWrite,
  goAway,
  refuseContracts,
  refuseSheet,
  takeOut,
} from '@tests/editor/only-copy-question/support';
import type { MakeRoom } from '@tests/editor/only-copy-question/support';
import {
  BAR,
  barOf,
  mendDisk,
  refuseWrites,
  refusedFile,
  stay,
  swapProject,
  watchBar,
  writeHalf,
} from './support';

beforeEach(() => initI18n('ru'));

afterEach(async () => {
  await cleanUp();
  await initI18n('en');
});

/** "Save", and the window has been told that the write is over. */
function saveToEnd(room: Room): Promise<void> {
  return untilWriteEnds(room, () => room.save());
}

async function untilWriteEnds(room: Room, write: () => Promise<unknown>): Promise<void> {
  const ended = new Promise<void>((resolve) => {
    const stop = room.open().persistence.onSaveEnd(() => {
      stop();
      resolve();
    });
  });

  await write();
  await ended;
}

async function bothEditedOverForeign(): Promise<Room> {
  const room = await enterRoom();

  await lay(room, BOTH_FOREIGN);
  editPart(room, 'sheet');
  editPart(room, 'contracts');

  return room;
}

/** The bar speaks of the diagram: neither of its files is its own. */
async function stayOverBoth(): Promise<Room> {
  const room = await bothEditedOverForeign();

  await stay(room);
  expect(barOf(room)).toBe(BAR.schema);

  return room;
}

async function sheetOverDisk(file: string): Promise<Room> {
  const room = await enterRoom();

  editPart(room, 'sheet');
  refuseWrites(room, file);

  return room;
}

async function foreignSheetContractEdited() {
  const room = await refuseSheet();

  editPart(room, 'contracts');

  return room;
}

async function takenOut() {
  const room = await enterRoom();

  await takeOut(room, [SHEET]);
  refuseWrites(room, SHEET);
  editPart(room, 'sheet');

  return room;
}

async function foreignContractsSheetRefused() {
  const room = await refuseContracts();

  refuseWrites(room, SHEET);
  editPart(room, 'sheet');

  return room;
}

describe('the bar names what is not on disk, whatever the edits are', () => {
  it.each<[string, { make: MakeRoom; bar: string; file: string }]>([
    ['no sheet, the edit undone', { make: refuseSheet, bar: BAR.schema, file: SHEET }],
    [
      'no sheet, a contract edited',
      { make: foreignSheetContractEdited, bar: BAR.schema, file: SHEET },
    ],
    [
      'neither file, both parts edited',
      { make: bothEditedOverForeign, bar: BAR.schema, file: SHEET },
    ],
    [
      'the diagram taken out with its sheet, the disk refuses',
      { make: takenOut, bar: BAR.schema, file: SHEET },
    ],
    [
      'no contracts, the edit undone',
      { make: refuseContracts, bar: BAR.contracts, file: CONTRACTS_PATH_X },
    ],
    [
      'no contracts, the disk refuses an edit of the sheet',
      { make: foreignContractsSheetRefused, bar: BAR.contracts, file: SHEET },
    ],
  ])('%s', async (_, { make, bar, file }) => {
    const room = await make();

    await stay(room);

    expect({ bar: barOf(room), file: refusedFile(room) }).toEqual({ bar, file });
  });
});

async function firstContractUndone() {
  const room = await enterRoom({ file: null });

  await lay(room, { [CONTRACTS_PATH_X]: NEWER_CONTRACTS });
  room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('c1') });
  await room.save();
  undo(room);
  expect(shownTitles(room)).toEqual([]);
  // With nothing of the contracts left the save would pass
  refuseWrites(room, SHEET);

  return room;
}

async function halfInForeignProject() {
  const room = await enterRoom();

  await writeHalf(room);
  mendDisk(room);
  await swapProject(room);

  return room;
}

describe('everything is on disk, or there is nothing to lose: the words of the changes', () => {
  it.each<[string, MakeRoom]>([
    ['the disk refuses the sheet', () => sheetOverDisk(SHEET)],
    ['only project.json is refused', () => sheetOverDisk(MANIFEST)],
    ['the first contract is refused and undone, the disk refuses too', firstContractUndone],
    ['half of a reversal, another project in the folder', halfInForeignProject],
  ])('%s', async (_, make) => {
    const room = await make();

    await stay(room);

    expect(barOf(room)).toBe(BAR.changes);
    expect(room.session.getSnapshot().notice).toStrictEqual({ kind: 'unsaved' });
  });
});

describe('a write changed what is not on disk: the standing bar speaks of the new', () => {
  it('the sheet is written, the contracts are refused', async () => {
    const room = await stayOverBoth();
    const seen = watchBar(room);

    await lay(room, { [SHEET]: null });
    await saveToEnd(room);

    expect(await writtenNames(room)).toContain('mine');
    expect(seen).toEqual([BAR.schema, BAR.contracts]);
    expect(refusedFile(room)).toBe(CONTRACTS_PATH_X);
  });

  // Over an empty place the window takes the contracts for missing too, without a look at the disk
  it.each([
    ['its own file is put back', { isOwnBack: true, bar: BAR.changes }],
    ['its place is empty', { isOwnBack: false, bar: BAR.contracts }],
  ])('the sheet is written, project.json is refused: %s', async (_, { isOwnBack, bar }) => {
    const room = await enterRoom();
    const own = await room.world.get(SHEET);

    await lay(room, { [SHEET]: OTHER_SHEET });
    editPart(room, 'sheet');
    await stay(room);
    const seen = watchBar(room);

    await lay(room, { [SHEET]: isOwnBack ? own : null });
    refuseWrites(room, MANIFEST);
    await saveToEnd(room);

    expect(await writtenNames(room)).toContain('mine');
    expect(seen).toEqual([BAR.schema, bar]);
  });

  it('the sheet is replaced by a file of another diagram', async () => {
    const room = await sheetOverDisk(SHEET);

    await stay(room);
    const seen = watchBar(room);

    mendDisk(room);
    await lay(room, { [SHEET]: OTHER_SHEET });
    await saveToEnd(room);

    expect(seen).toEqual([BAR.changes, BAR.schema]);
  });

  it('everything is written: both bars go', async () => {
    const room = await refuseContracts();

    await stay(room);
    const seen = watchBar(room);

    await lay(room, { [CONTRACTS_PATH_X]: null });
    await saveToEnd(room);

    expect(seen).toEqual([BAR.contracts, null]);
    expect({ status: room.status(), file: refusedFile(room) }).toEqual({
      status: 'saved',
      file: undefined,
    });
  });
});

describe('until the next write has ended the words stay', () => {
  it('an edit, "Undo" and "Redo", nothing saved', async () => {
    const room = await stayOverBoth();
    const seen = watchBar(room);

    await lay(room, { [SHEET]: null, [CONTRACTS_PATH_X]: null });
    room.calls.log = [];
    nameNode(room, 'again');
    undo(room);
    redo(room);

    expect({ seen, calls: room.calls.log }).toEqual({ seen: [BAR.schema], calls: [] });
  });

  it('the sheet is written already, the contracts are being looked at', async () => {
    const room = await stayOverBoth();
    const seen = watchBar(room);
    const during: unknown[] = [];

    await lay(room, { [SHEET]: null });

    room.calls.before('writeText', SHEET, () =>
      room.calls.before('readBytes', CONTRACTS_PATH_X, async () => {
        during.push((await writtenNames(room)).includes('mine'), barOf(room), [...seen]);
      }),
    );

    await saveToEnd(room);

    expect(during).toEqual([true, BAR.schema, [BAR.schema]]);
    expect(seen).toEqual([BAR.schema, BAR.contracts]);
  });
});

describe('a new refusal', () => {
  async function thenLeaveAgain(room: Room) {
    room.autosave(false);
    await stay(room);
    expect(barOf(room)).toBe(BAR.contracts);
  }

  it('does not bring back the closed bar', async () => {
    const room = await stayOverBoth();

    room.session.report(null);
    const seen = watchBar(room);

    await lay(room, { [SHEET]: null });
    room.autosave(true);
    await untilWriteEnds(room, () => room.open().persistence.flush());

    expect({ seen, status: room.status(), file: refusedFile(room) }).toEqual({
      seen: [null],
      status: 'error',
      file: CONTRACTS_PATH_X,
    });
    await thenLeaveAgain(room);
  });

  it('does not replace another message', async () => {
    const room = await stayOverBoth();

    failWrite(room);
    expect(await room.session.rename(SCHEMA_Z.id, 'other name')).toMatchObject({ ok: false });
    const told = room.session.getSnapshot().notice;

    expect(told).toMatchObject({ kind: 'rename' });

    await lay(room, { [SHEET]: null });
    await saveToEnd(room);

    expect(room.session.getSnapshot().notice).toBe(told);
    expect(refusedFile(room)).toBe(CONTRACTS_PATH_X);
    await thenLeaveAgain(room);
  });
});

describe('another diagram is opened from under the bar', () => {
  async function openZulu(room: Room) {
    await goAway(room);
    room.session.answerLeave('discard');
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
  }

  it('the bar goes, a refusal of the other diagram has words of its own', async () => {
    const room = await stayOverBoth();
    const seen = watchBar(room);

    await openZulu(room);
    room.dispatch({ type: 'renameSchema', name: 'edited' });
    refuseWrites(room, SCHEMA_Z.file);
    await saveToEnd(room);
    expect(seen, 'a refused write alone tells nothing').toEqual([BAR.schema, null]);

    room.session.select(SCHEMA_X.id);
    await waitUntil(() => expect(question(room)).not.toBeNull());
    room.session.answerLeave('save');
    await waitUntil(() => expect(barOf(room)).not.toBeNull());

    expect(seen).toEqual([BAR.schema, null, BAR.changes]);
    expect(room.open().schemaId).toBe(SCHEMA_Z.id);
  });
});

it('the diagram is renamed under the bar: the bar goes, and only a new way out brings it', async () => {
  const room = await refuseContracts();

  await stay(room);
  const seen = watchBar(room);

  expect(await room.session.rename(SCHEMA_X.id, 'renamed')).toMatchObject({ ok: true });
  await saveToEnd(room);
  expect({ seen, status: room.status() }).toEqual({
    seen: [BAR.contracts, null],
    status: 'error',
  });

  await stay(room);

  expect(barOf(room)).toBe(BAR.contracts);
});

it('the last contract is removed: the words stay till the next save, then the bar is right', async () => {
  const room = await refuseContracts();

  await stay(room);
  const seen = watchBar(room);

  room.dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c1' });
  expect(barOf(room)).toBe(BAR.contracts);
  await saveToEnd(room);

  expect({ seen, status: room.status() }).toEqual({
    seen: [BAR.contracts, BAR.changes],
    status: 'error',
  });
});

it('only the sheet is edited after the bar about the contracts: a save keeps the words', async () => {
  const room = await refuseContracts();

  await stay(room);
  const seen = watchBar(room);

  editPart(room, 'sheet');
  await saveToEnd(room);

  expect(await writtenNames(room)).toContain('mine');
  expect({ seen, isSheetEdited: room.editor().hasUnsavedSchemaEdit }).toEqual({
    seen: [BAR.contracts],
    isSheetEdited: false,
  });
});
