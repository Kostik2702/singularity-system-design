// @vitest-environment node
// An edit refused because of a file of somebody else and then undone: the part is not on the disk, so the window goes
// on saying so.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  GIT_SHEET,
  MANIFEST,
  NAMES,
  NEWER_CONTRACTS,
  NEWER_SHEET,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  OWN_CONTRACTS,
  SHEET,
  cleanUp,
  editPart,
  enterRoom,
  expectAsksToClose,
  giveContractsPath,
  latin,
  lay,
  refusedWith,
  refuseThenUndo,
  redo,
  shownNames,
  shownTitles,
  toldBy,
  undo,
  writesIn,
  writtenNames,
} from './support';
import type { EditedPart, Room } from './support';

afterEach(cleanUp);

const MISMATCH_OF_SHEET = refusedWith('schema_mismatch', SHEET);
const MISMATCH_OF_CONTRACTS = refusedWith('schema_mismatch', CONTRACTS_PATH_X);

const FOREIGN_SHEETS: [string, { file: string; code: string }][] = [
  ['the sheet of another diagram', { file: OTHER_SHEET, code: 'schema_mismatch' }],
  ['a contracts file', { file: OTHER_CONTRACTS, code: 'schema_mismatch' }],
  ['its own contracts file', { file: OWN_CONTRACTS, code: 'schema_mismatch' }],
  ['a newer version of the sheet', { file: NEWER_SHEET, code: 'newer_version' }],
];

describe('the sheet', () => {
  it.each(FOREIGN_SHEETS)('%s in its place: "Undo" keeps the error', async (_, { file, code }) => {
    const room = await enterRoom();

    await lay(room, { [SHEET]: file });
    const files = await room.world.snap();

    await refuseThenUndo({ part: 'sheet', files: {}, room });

    expect(toldBy(room)).toEqual(refusedWith(code, SHEET));
    expect(room.open().persistence.failure?.isContractsOnly).toBe(false);
    expect(shownNames(room)).toEqual(NAMES);
    await expectAsksToClose(room);
    await room.save();
    expect(toldBy(room)).toEqual(refusedWith(code, SHEET));
    expect(writesIn(room)).toEqual([]);
    expect(await room.world.snap()).toEqual(files);
  });

  it.each([
    ['the sheet of another diagram', OTHER_SHEET],
    ['a contracts file', OTHER_CONTRACTS],
    ['a newer version of the sheet', NEWER_SHEET],
  ])('%s behind a broken project.json: the bar speaks of project.json', async (_, file) => {
    const code = file === NEWER_SHEET ? 'newer_version' : 'manifest_unreadable';
    const path = file === NEWER_SHEET ? SHEET : MANIFEST;
    const room = await refuseThenUndo({
      part: 'sheet',
      files: { [SHEET]: file, [MANIFEST]: '<<<<<<< HEAD\n{}' },
    });

    expect(toldBy(room)).toEqual(refusedWith(code, path));
    await expectAsksToClose(room);
    expect(await room.disk(SHEET)).toBe(latin(file));
  });
});

const FOREIGN_CONTRACTS: [string, { put: (room: Room) => Promise<void>; code: string }][] = [
  [
    'contracts of another diagram of the project',
    { put: (room) => lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS }), code: 'schema_mismatch' },
  ],
  [
    'contracts of a newer version',
    { put: (room) => lay(room, { [CONTRACTS_PATH_X]: NEWER_CONTRACTS }), code: 'newer_version' },
  ],
  ['a path given to another diagram', { put: giveContractsPath, code: 'contracts_path_conflict' }],
];

describe('the contracts', () => {
  it.each(FOREIGN_CONTRACTS)(
    '%s: the error outlives "Undo" and the way back to the sheet',
    async (_, { put, code }) => {
      const room = await enterRoom();

      await put(room);
      await refuseThenUndo({ part: 'contracts', files: {}, room });
      const files = await room.world.snap();

      room.leave();
      await room.settled();
      expect(toldBy(room)).toEqual(refusedWith(code, CONTRACTS_PATH_X));
      expect(room.open().persistence.failure?.isContractsOnly).toBe(true);
      await expectAsksToClose(room);
      await room.enter();
      expect(shownTitles(room)).toEqual(['c1']);
      await room.save();

      expect(toldBy(room)).toEqual(refusedWith(code, CONTRACTS_PATH_X));
      expect(writesIn(room)).toEqual([]);
      expect(await room.world.snap()).toEqual(files);
    },
  );

  it('refused because of the sheet: the sheet is what stays unsaved', async () => {
    const room = await refuseThenUndo({ part: 'contracts', files: { [SHEET]: OTHER_SHEET } });
    const files = await room.world.snap();

    expect(toldBy(room)).toEqual(MISMATCH_OF_SHEET);
    expect(room.open().persistence.failure?.isContractsOnly).toBe(true);
    await room.save();

    expect(toldBy(room)).toEqual(MISMATCH_OF_SHEET);
    expect(room.open().persistence.failure?.isContractsOnly).toBe(false);
    expect(await room.world.snap()).toEqual(files);
  });

  it.each([
    ['somebody else in the place still', { place: OTHER_SHEET, sheet: null, title: 'c1' }],
    ['nothing in the place', { place: null, sheet: NAMES, title: 'mine' }],
    [
      'another version of the sheet',
      { place: GIT_SHEET, sheet: ['From git', 'Ledger', 'Books'], title: 'mine' },
    ],
  ])('an edit that is not undone, %s', async (_, { place, sheet, title }) => {
    const room = await refuseThenUndo({ part: 'contracts', files: { [SHEET]: OTHER_SHEET } });

    redo(room);
    await lay(room, { [SHEET]: place });
    await room.save();

    expect(room.status()).toBe(sheet === null ? 'error' : 'saved');
    expect(await room.titles()).toEqual({ e1: [title] });

    if (sheet === null) {
      expect(await room.disk(SHEET)).toBe(latin(OTHER_SHEET));
    } else {
      expect(await writtenNames(room)).toEqual(sheet);
    }
  });
});

interface Moment {
  part: EditedPart;
  files: Record<string, string>;
  call: ['readBytes' | 'readText', string];
  told: object;
}

const MOMENTS: [string, Moment][] = [
  [
    'the sheet',
    {
      part: 'sheet',
      files: { [SHEET]: OTHER_SHEET },
      call: ['readBytes', SHEET],
      told: MISMATCH_OF_SHEET,
    },
  ],
  [
    'the contracts',
    {
      part: 'contracts',
      files: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS },
      call: ['readBytes', CONTRACTS_PATH_X],
      told: MISMATCH_OF_CONTRACTS,
    },
  ],
  [
    'the contracts, somebody else in place of the sheet',
    {
      part: 'contracts',
      files: { [SHEET]: OTHER_SHEET },
      call: ['readBytes', SHEET],
      told: MISMATCH_OF_SHEET,
    },
  ],
];

describe('the moment of "Undo" changes nothing', () => {
  it.each(MOMENTS)('%s: undone before the disk answers', async (_, { part, files, call, told }) => {
    const room = await enterRoom();
    let undoneAt = '';

    await lay(room, files);
    editPart(room, part);

    room.calls.before(call[0], call[1], () => {
      undoneAt = room.status();
      undo(room);
    });

    await room.save();

    expect(undoneAt).toBe('saving');
    expect(toldBy(room)).toEqual(told);
    await expectAsksToClose(room);
  });

  it.each([
    ['sheet', { files: { [SHEET]: OTHER_SHEET }, told: MISMATCH_OF_SHEET }],
    ['contracts', { files: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS }, told: MISMATCH_OF_CONTRACTS }],
  ] as const)('%s: "Redo", then "Undo" ask the disk nothing', async (part, { files, told }) => {
    const room = await refuseThenUndo({ part, files });
    const seen = [];

    for (const press of [redo, undo, redo, undo]) {
      press(room);
      seen.push(toldBy(room));
    }

    expect(seen).toEqual([told, told, told, told]);
    expect(room.calls.log).toEqual([]);
  });
});
