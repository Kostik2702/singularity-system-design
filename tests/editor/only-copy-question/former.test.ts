// @vitest-environment node
// While the window does not know that a part is missing, or knows that its file is on disk, both questions speak of the
// changes as before; so they do over half of a reversal and when the document holds no contract to lose.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  MANIFEST,
  NEWER_CONTRACTS,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  PLACES,
  SCHEMA_X,
  SHEET,
  cleanUp,
  createCall,
  editPart,
  enterRoom,
  latin,
  lay,
  reverse,
  shownTitles,
  undo,
} from '@tests/editor/undo-after-refusal/support';
import type { EditedPart } from '@tests/editor/undo-after-refusal/support';
import {
  BOTH_NAME_HALF,
  askBoth,
  bothName,
  editAndSave,
  failWrite,
  mendWithoutStamp,
  loseKnown,
  loseRecordOnly,
  refuseContracts,
  refuseSheet,
  saveLostRefused,
} from './support';
import type { MakeRoom } from './support';

afterEach(cleanUp);

const MOVED = 'schemas/moved.json';

async function editedOnly() {
  const room = await enterRoom();

  editPart(room, 'sheet');

  return room;
}

/** The sheet is not its own on disk any more, and the window has not written since. */
async function foreignNotMet() {
  const room = await editedOnly();

  await lay(room, { [SHEET]: OTHER_SHEET });

  return room;
}

async function takenOutNotSaved() {
  const room = await enterRoom();

  await loseKnown(room, [SHEET, CONTRACTS_PATH_X]);
  editPart(room, 'sheet');

  return room;
}

async function editWrittenWithoutStamp() {
  const room = await enterRoom();

  failWrite(room, MANIFEST);
  await editAndSave(room, 'sheet');

  return room;
}

/** The foreign file is gone, the part is saved and edited once more. */
async function mendedThenEdited(part: EditedPart) {
  const room = part === 'sheet' ? await refuseSheet() : await refuseContracts();

  await lay(room, { [PLACES[part]]: null });
  await room.save();
  expect(room.status()).toBe('saved');
  editPart(room, part, 'again');

  return room;
}

async function thenEditSheet(make: MakeRoom) {
  const room = await make();

  editPart(room, 'sheet', 'again');

  return room;
}

/** "Undo" during a write that passes, the disk refuses the next one. */
async function lagThenBroken(part: EditedPart) {
  const room = await enterRoom();

  editPart(room, part);

  room.calls.before('writeText', PLACES[part], () => {
    undo(room);
    failWrite(room, PLACES[part]);
  });

  await room.save();
  expect(room.status()).toBe('error');

  return room;
}

async function writtenWithoutStamp(part: EditedPart) {
  const room = await enterRoom();

  failWrite(room, MANIFEST);
  await editAndSave(room, part);
  undo(room);

  return room;
}

/** Only the record of the diagram is gone, its files lie where they were. */
async function lostRecord() {
  const room = await enterRoom();

  await loseRecordOnly(room);
  failWrite(room, MANIFEST);
  await saveLostRefused(room);
  expect(await room.disk(SHEET)).toBeDefined();
  expect(await room.disk()).toBeDefined();

  return room;
}

/** `foreign` is what lies at the new place; with `null` nothing does, and the disk refuses to write there. */
async function movedByManifest(foreign: string | null) {
  const room = await enterRoom();

  room.calls.before('writeText', SHEET, async () => {
    await room.world.edit((all) =>
      all.map((entry) => (entry.id === SCHEMA_X.id ? { ...entry, file: MOVED } : entry)),
    );

    if (foreign === null) {
      failWrite(room, MOVED);
    } else {
      await lay(room, { [MOVED]: foreign });
    }
  });

  await editAndSave(room, 'sheet');
  undo(room);

  return room;
}

/** Both files of a lost diagram lie again and are left as they lie, `project.json` is refused each time. */
async function bothFoundWithoutRecord() {
  const room = await enterRoom();
  const files = {
    [SHEET]: await room.world.get(SHEET),
    [CONTRACTS_PATH_X]: await room.world.get(CONTRACTS_PATH_X),
  };

  await loseKnown(room, [SHEET, CONTRACTS_PATH_X]);
  room.calls.fails = (entry) => entry === `writeText ${MANIFEST}`;
  await saveLostRefused(room);
  await lay(room, files);
  await room.save();
  expect(room.status()).toBe('error');
  expect(await room.world.snap()).toMatchObject(
    Object.fromEntries(Object.entries(files).map(([file, text]) => [file, latin(text)])),
  );

  return room;
}

const KNOWN_ON_DISK: [string, MakeRoom][] = [
  ['an edit that is not saved, a sound disk', editedOnly],
  ['the sheet is ahead, the next write broke', () => lagThenBroken('sheet')],
  ['the contracts are ahead, the next write broke', () => lagThenBroken('contracts')],
  ['the sheet is written without its stamp', () => writtenWithoutStamp('sheet')],
  ['the contracts are written without their stamp', () => writtenWithoutStamp('contracts')],
  ['refused contracts are written later without their stamp', () => mendWithoutStamp('contracts')],
  ['only the record is gone and is not written back', lostRecord],
  ['both files of a lost diagram are found, its record is refused', bothFoundWithoutRecord],
  ['project.json names another file, the disk refuses it', () => movedByManifest(null)],
  ['project.json names another file, a foreign one lies there', () => movedByManifest(OTHER_SHEET)],
  ['an edit, the sheet was replaced and nothing was written since', foreignNotMet],
  ['an edit, the diagram was taken out and no save was tried', takenOutNotSaved],
  ['the sheet is written without its stamp, the edit stays', editWrittenWithoutStamp],
  ['the sheet is ahead, then an edit', () => thenEditSheet(() => lagThenBroken('sheet'))],
  ['only the record is gone, then an edit', () => thenEditSheet(lostRecord)],
  ['the sheet is mended and saved, then an edit', () => mendedThenEdited('sheet')],
  ['the contracts are mended and saved, then an edit', () => mendedThenEdited('contracts')],
];

describe('an ordinary edit, or a file known to be on disk', () => {
  it.each(KNOWN_ON_DISK)('%s', async (_, make) => {
    const room = await make();

    expect(await askBoth(room)).toEqual(bothName('changes'));
  });
});

describe('half of a reversal is on disk', () => {
  it.each([
    ['the reversal is not undone', { hasMore: false }],
    ['the reversal is not undone, a node is renamed after it', { hasMore: true }],
  ])('%s', async (_, { hasMore }) => {
    const room = await enterRoom();

    room.calls.before('writeText', CONTRACTS_PATH_X, () =>
      room.calls.before('readBytes', SHEET, () => lay(room, { [SHEET]: OTHER_SHEET })),
    );

    await reverse(room);
    await room.save();

    if (hasMore) {
      editPart(room, 'sheet');
    }

    expect(await askBoth(room)).toEqual(BOTH_NAME_HALF);
  });

  it('the reversal is undone during the write of the contracts', async () => {
    const room = await enterRoom();

    await reverse(room);

    room.calls.before('writeText', CONTRACTS_PATH_X, () => {
      undo(room);
      room.calls.before('readBytes', SHEET, () =>
        lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS }),
      );
    });

    await room.save();

    expect(await askBoth(room)).toEqual(BOTH_NAME_HALF);
  });
});

describe('no contract is in the window', () => {
  it.each([
    ['the last one is removed', { hasSheetEdit: false }],
    ['the last one is removed, a node is renamed', { hasSheetEdit: true }],
  ])('%s', async (_, { hasSheetEdit }) => {
    const room = await refuseContracts();

    expect(shownTitles(room)).toHaveLength(1);
    room.dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c1' });

    if (hasSheetEdit) {
      editPart(room, 'sheet');
    }

    expect(shownTitles(room)).toEqual([]);
    expect(await askBoth(room)).toEqual(bothName('changes'));
  });

  it('the first contract is refused and undone', async () => {
    const room = await enterRoom({ file: null });

    await lay(room, { [CONTRACTS_PATH_X]: NEWER_CONTRACTS });
    room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('c1') });
    await room.save();
    undo(room);

    expect(room.status()).toBe('error');
    expect(shownTitles(room)).toEqual([]);
    expect(await askBoth(room)).toEqual(bothName('changes'));
  });

  it('the file held an empty list for the edge', async () => {
    const room = await enterRoom({ file: { e1: [] } });

    await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('c1') });
    await room.save();
    undo(room);

    expect(room.status()).toBe('error');
    expect(await askBoth(room)).toEqual(bothName('changes'));
  });
});
