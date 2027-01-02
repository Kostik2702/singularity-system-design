// @vitest-environment node
// An edit is left in the window while a part is nowhere but in it: both questions name that part all the same, and an
// edit of the sheet beside missing contracts is told of too.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  MANIFEST,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  SHEET,
  cleanUp,
  editPart,
  enterRoom,
  lay,
  question,
  redo,
  reverse,
  shownNames,
  undo,
  waitUntil,
} from '@tests/editor/undo-after-refusal/support';
import type { EditedPart, Room } from '@tests/editor/undo-after-refusal/support';
import {
  askBoth,
  askToClose,
  bothName,
  cancelLeave,
  editAndSave,
  failWrite,
  goAway,
  loseKnown,
  namedOnLeave,
  refuseBoth,
  refuseContracts,
  refuseContractsEditSheet,
  refuseSheet,
  saveLostRefused,
  takeOut,
} from './support';
import type { MakeRoom } from './support';

afterEach(cleanUp);

const FILES_X = [SHEET, CONTRACTS_PATH_X];

/** The edits stay, and the disk has refused them once more. */
async function editLeft(make: MakeRoom, ...parts: EditedPart[]) {
  const room = await make();

  for (const part of parts) {
    editPart(room, part, 'left');
  }

  await room.save();
  expect(room.status()).toBe('error');

  return room;
}

async function redone(make: MakeRoom) {
  const room = await make();

  redo(room);

  return room;
}

/** The bar's "Save the diagram" is refused by the disk, the node is renamed after it. */
async function lostThenEdited() {
  const room = await enterRoom();

  await loseKnown(room, FILES_X);
  failWrite(room, SHEET);
  await saveLostRefused(room);
  editPart(room, 'sheet');

  return room;
}

async function editedThenLost() {
  const room = await enterRoom();

  await loseKnown(room, FILES_X);
  editPart(room, 'sheet');
  failWrite(room, SHEET);
  await room.save();
  expect(room.status()).toBe('error');
  expect(await room.disk(SHEET)).toBeUndefined();

  return room;
}

/** Somebody else lies at the old place, so a free name is taken, and the disk refuses to write there. */
async function lostBesideForeign() {
  const room = await enterRoom();

  await loseKnown(room, FILES_X);
  await lay(room, { [SHEET]: OTHER_SHEET });
  room.calls.fails = (entry) => /^writeText schemas\/x[^.]*\.json$/.test(entry);
  await editAndSave(room, 'sheet');

  return room;
}

/** The contracts of a lost diagram are saved, its sheet is refused by the disk. */
async function lostWithContractEdit() {
  const room = await enterRoom();

  await takeOut(room, FILES_X);
  failWrite(room, SHEET);
  await editAndSave(room, 'contracts');
  editPart(room, 'contracts', 'left');
  expect(await room.disk(SHEET)).toBeUndefined();

  return room;
}

const SCHEMA_NAMED: [string, MakeRoom][] = [
  ['no sheet, an edit of the sheet', () => editLeft(refuseSheet, 'sheet')],
  ['no sheet, an edit of the contracts', () => editLeft(refuseSheet, 'contracts')],
  ['no sheet, an edit of both', () => editLeft(refuseSheet, 'sheet', 'contracts')],
  ['no sheet, the edit is brought back by "Redo"', () => redone(refuseSheet)],
  ['neither part, an edit of both', () => editLeft(refuseBoth, 'sheet', 'contracts')],
  ['the diagram is taken out, refused by the disk, then edited', lostThenEdited],
  ['the diagram is taken out, its edit is refused by the disk', editedThenLost],
  ['the diagram is taken out, a foreign file is at its old place', lostBesideForeign],
  ['the diagram is taken out, an edit of the contracts', lostWithContractEdit],
];

describe('the sheet is not on disk: both questions name the diagram', () => {
  it.each(SCHEMA_NAMED)('%s', async (_, make) => {
    const room = await make();
    const files = await room.world.snap();

    expect(room.open().persistence.hasUnsavedChanges()).toBe(true);
    expect(await askBoth(room)).toEqual(bothName('schema'));
    expect(await room.world.snap()).toEqual(files);
  });
});

/** The sheet went to disk without its stamp, and its edit is undone: it is owed, but not edited. */
async function sheetMarkedOnly() {
  const room = await refuseContracts();

  editPart(room, 'contracts', 'left');
  editPart(room, 'sheet');
  failWrite(room, MANIFEST);
  await room.save();
  undo(room);
  expect({ name: shownNames(room)[0], isOwed: room.editor().hasUnsavedSchema }).toEqual({
    name: 'Web',
    isOwed: true,
  });

  return room;
}

async function contractsEdited() {
  const room = await refuseContracts();

  editPart(room, 'contracts', 'left');

  return room;
}

const CONTRACTS_NAMED: [string, MakeRoom][] = [
  ['the edit is undone', refuseContracts],
  ['an edit of the contracts', contractsEdited],
  ['the edit is brought back by "Redo"', () => redone(refuseContracts)],
  ['the sheet is marked by the writer, not edited', sheetMarkedOnly],
];

describe('only the contracts are not on disk, the sheet is not edited', () => {
  it.each(CONTRACTS_NAMED)('%s: the contracts are named, after "Save" too', async (_, make) => {
    const room = await make();

    expect(await askBoth(room)).toEqual(bothName('contracts'));

    const closing = await askToClose(room);

    closing.guard.answer('save');
    await waitUntil(() => expect(closing.guard.getState().error).toBeTruthy());

    expect(closing.guard.getState()).toMatchObject({
      isBusy: false,
      windowOnlyPart: 'contracts',
      hasRefusedContracts: true,
    });
    closing.guard.answer('cancel');
  });
});

describe('only the contracts are not on disk, the sheet is edited', () => {
  it.each([
    ['the sheet alone', refuseContractsEditSheet],
    ['both parts', async () => thenSheet(await contractsEdited())],
  ] as [string, MakeRoom][])('%s: both are named, no file is touched', async (_, make) => {
    const room = await make();
    const files = await room.world.snap();

    expect(await askBoth(room)).toEqual(bothName('contracts_with_sheet_edit'));
    expect(await room.world.snap()).toEqual(files);
  });

  it('the edge is turned round: the contracts are refused first, the sheet is not written', async () => {
    const room = await enterRoom();

    await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    await reverse(room);
    await room.save();

    expect(room.calls.log).not.toContain(`writeText ${SHEET}`);
    expect(await askBoth(room)).toEqual(bothName('contracts_with_sheet_edit'));
  });

  it('"Don\'t save" closes the window and leaves the files as they lie', async () => {
    const room = await refuseContractsEditSheet();
    const files = await room.world.snap();
    const closing = await askToClose(room);

    closing.guard.answer('discard');
    await waitUntil(() => expect(closing.request.state).toBe('closed'));

    expect(await room.world.snap()).toEqual(files);
  });
});

function thenSheet(room: Room): Room {
  editPart(room, 'sheet');

  return room;
}

interface UnderQuestion {
  make: MakeRoom;
  before: string;
  /** What changes on the disk while the question stands. */
  meanwhile?: (room: Room) => unknown;
  after: { named: string; hasError: boolean; isContractsOnly: boolean };
}

async function bothEditedForeignContracts() {
  const room = await enterRoom();

  editPart(room, 'contracts');
  editPart(room, 'sheet');
  await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });

  return room;
}

async function editedForeignSheet() {
  const room = await enterRoom();

  editPart(room, 'sheet');
  await lay(room, { [SHEET]: OTHER_SHEET });

  return room;
}

const UNDER_QUESTION: [string, UnderQuestion][] = [
  [
    'the sheet is refused: the diagram is named',
    {
      make: editedForeignSheet,
      before: 'changes',
      after: { named: 'schema', hasError: true, isContractsOnly: false },
    },
  ],
  [
    'the disk refuses the sheet, the contracts are foreign: both are named',
    {
      make: bothEditedForeignContracts,
      before: 'changes',
      meanwhile: (room) => failWrite(room, SHEET),
      after: { named: 'contracts_with_sheet_edit', hasError: true, isContractsOnly: false },
    },
  ],
  [
    'the sheet is written, the contracts are refused: they are named',
    {
      make: refuseContractsEditSheet,
      before: 'contracts_with_sheet_edit',
      after: { named: 'contracts', hasError: true, isContractsOnly: true },
    },
  ],
  [
    'both are written: the words of the changes, no refusal',
    {
      make: refuseContractsEditSheet,
      before: 'contracts_with_sheet_edit',
      meanwhile: (room) => lay(room, { [CONTRACTS_PATH_X]: null }),
      after: { named: 'changes', hasError: false, isContractsOnly: false },
    },
  ],
];

describe('a save under the open question changes what it names', () => {
  it.each(UNDER_QUESTION)('leaving, %s', async (_, { make, before, meanwhile, after }) => {
    const room = await make();

    await goAway(room);
    expect(namedOnLeave(room)).toBe(before);
    await meanwhile?.(room);
    await room.save();

    await waitUntil(() =>
      expect({
        named: namedOnLeave(room),
        hasError: Boolean(question(room)?.error),
        isContractsOnly: question(room)?.hasRefusedContracts ?? false,
      }).toEqual(after),
    );
    await cancelLeave(room);
  });

  it.each(UNDER_QUESTION)('closing, %s', async (_, { make, before, meanwhile, after }) => {
    const room = await make();
    const closing = await askToClose(room);

    expect(closing.named()).toBe(before);
    await meanwhile?.(room);
    await room.save();

    await waitUntil(() =>
      expect({
        named: closing.named(),
        hasError: Boolean(closing.guard.getState().error),
        isContractsOnly: closing.guard.getState().hasRefusedContracts ?? false,
      }).toEqual(after),
    );
    expect(closing.windowAsked).toEqual(['unsaved']);
    closing.guard.answer('cancel');
  });
});

it('a lost diagram is written at last: its next edit is a change', async () => {
  const room = await editedThenLost();

  await room.save();
  expect(room.status()).toBe('saved');
  expect(await room.disk(SHEET)).toBeDefined();
  editPart(room, 'sheet', 'again');

  expect(await askBoth(room)).toEqual(bothName('changes'));
});
