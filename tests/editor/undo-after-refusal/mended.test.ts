// @vitest-environment node
// The place of the refused part is put in order, or not, and the person presses "Save" with nothing edited or with a
// new edit.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  GIT_CONTRACTS,
  GIT_SHEET,
  MERGE_MARKS,
  NAMES,
  NEWER_CONTRACTS,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  OWN_CONTRACTS,
  SAVED,
  SHEET,
  cleanUp,
  createCall,
  editPart,
  enterRoom,
  expectClosesQuietly,
  fileOf,
  latin,
  lay,
  nameNode,
  refusedWith,
  refuseThenUndo,
  redo,
  shownNames,
  shownTitles,
  toldBy,
  undo,
  writtenNames,
} from './support';
import type { EditedPart, Room } from './support';

afterEach(cleanUp);

const GIT_NAMES = ['From git', 'Ledger', 'Books'];

function writesOf(room: Room, file: string): number {
  return room.calls.log.filter((call) => call === `writeText ${file}`).length;
}

describe('the sheet was refused and undone, then "Save"', () => {
  it.each([
    ['nothing', { place: null, names: NAMES, writes: 1 }],
    ['the very sheet the window wrote', { place: 'own', names: NAMES, writes: 0 }],
    ['another version of the sheet', { place: GIT_SHEET, names: GIT_NAMES, writes: 0 }],
    ['a file nobody can tell the owner of', { place: MERGE_MARKS, names: NAMES, writes: 1 }],
  ])('%s in its place', async (_, { place, names, writes }) => {
    const room = await enterRoom();
    const own = await room.world.get(SHEET);

    await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET }, room });
    await lay(room, { [SHEET]: place === 'own' ? own : place });
    const lying = place === null ? null : await room.disk(SHEET);

    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await writtenNames(room)).toEqual(names);
    expect(writesOf(room, SHEET)).toBe(writes);
    await expectClosesQuietly(room);

    if (writes === 0) {
      expect(await room.disk(SHEET)).toBe(lying);
    }
  });

  it('with the contracts never loaded: the sheet alone is looked at', async () => {
    const room = await enterRoom();

    room.leave();
    expect(room.phase()).not.toBe('ready');
    await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET }, room });
    await lay(room, { [SHEET]: GIT_SHEET, [CONTRACTS_PATH_X]: GIT_CONTRACTS });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.disk(SHEET)).toBe(latin(GIT_SHEET));
    expect(room.onContractsPath()).toEqual([]);
  });
});

interface Beside {
  /** `by contracts`: the sheet, by the refusal of a contract; `both, one mended`: the contracts were saved since. */
  marked: 'sheet' | 'by contracts' | 'both' | 'both, one mended';
  sheet: string | null;
  contracts: string | null;
  names: string[];
  title: string;
  copies: string[];
  writes: number;
}

const BESIDE: [string, Beside][] = [
  [
    'both, the contracts were saved since, the sheet came back without them',
    {
      marked: 'both, one mended',
      sheet: GIT_SHEET,
      contracts: null,
      names: GIT_NAMES,
      title: 'c1',
      copies: [],
      writes: 1,
    },
  ],
  [
    'the sheet, found by a contract, both came back otherwise',
    {
      marked: 'by contracts',
      sheet: GIT_SHEET,
      contracts: GIT_CONTRACTS,
      names: GIT_NAMES,
      title: 'from git',
      copies: [],
      writes: 0,
    },
  ],
  [
    'both, the contracts were saved since, both came back otherwise',
    {
      marked: 'both, one mended',
      sheet: GIT_SHEET,
      contracts: GIT_CONTRACTS,
      names: GIT_NAMES,
      title: 'from git',
      copies: [],
      writes: 0,
    },
  ],
  [
    'the sheet, both came back otherwise',
    {
      marked: 'sheet',
      sheet: GIT_SHEET,
      contracts: GIT_CONTRACTS,
      names: GIT_NAMES,
      title: 'from git',
      copies: [],
      writes: 0,
    },
  ],
  [
    'the sheet, it came back without the contracts',
    {
      marked: 'sheet',
      sheet: GIT_SHEET,
      contracts: null,
      names: GIT_NAMES,
      title: 'c1',
      copies: [],
      writes: 1,
    },
  ],
  [
    'the sheet, only other contracts are there',
    {
      marked: 'sheet',
      sheet: null,
      contracts: GIT_CONTRACTS,
      names: NAMES,
      title: 'c1',
      copies: [GIT_CONTRACTS],
      writes: 1,
    },
  ],
  [
    'both, the contracts came back as they are in the window',
    {
      marked: 'both',
      sheet: GIT_SHEET,
      contracts: OWN_CONTRACTS,
      names: GIT_NAMES,
      title: 'c1',
      copies: [],
      writes: 0,
    },
  ],
  [
    'both, both came back otherwise',
    {
      marked: 'both',
      sheet: GIT_SHEET,
      contracts: GIT_CONTRACTS,
      names: GIT_NAMES,
      title: 'c1',
      copies: [GIT_CONTRACTS],
      writes: 1,
    },
  ],
];

/** The contracts are refused by the file in their own place first, then the sheet by the one in its place. */
async function refuseBoth(): Promise<Room> {
  const room = await refuseThenUndo({
    part: 'contracts',
    files: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS },
  });

  return refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET }, room });
}

/** The contracts are saved after their refusal, and the sheet is refused later. */
async function refuseOneAfterAnother(): Promise<Room> {
  const room = await refuseThenUndo({
    part: 'contracts',
    files: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS },
  });

  await lay(room, { [CONTRACTS_PATH_X]: OWN_CONTRACTS });
  await room.save();
  expect(toldBy(room)).toEqual(SAVED);

  return refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET }, room });
}

const MARKINGS: Record<Beside['marked'], () => Promise<Room>> = {
  sheet: () => refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET } }),
  'by contracts': () => refuseThenUndo({ part: 'contracts', files: { [SHEET]: OTHER_SHEET } }),
  both: refuseBoth,
  'both, one mended': refuseOneAfterAnother,
};

describe('the contracts beside the sheet, refused:', () => {
  it.each(BESIDE)('%s', async (_, { marked, sheet, contracts, names, title, copies, writes }) => {
    const room = await MARKINGS[marked]();

    await lay(room, { [SHEET]: sheet, [CONTRACTS_PATH_X]: contracts });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect({
      names: await writtenNames(room),
      titles: await room.titles(),
      copies: await room.copies(),
      writes: writesOf(room, CONTRACTS_PATH_X),
      bars: room.bars().length,
    }).toEqual({
      names,
      titles: { e1: [title] },
      copies: copies.map(latin),
      writes,
      bars: copies.length,
    });

    if (sheet !== null) {
      expect(await room.disk(SHEET)).toBe(latin(sheet));
    }
  });
});

describe('the contracts were refused and undone, then "Save"', () => {
  it.each([
    ['nothing', { place: null, copies: 0, writes: 1 }],
    ['the very contracts of the window', { place: OWN_CONTRACTS, copies: 0, writes: 0 }],
    ['other contracts of the diagram', { place: GIT_CONTRACTS, copies: 1, writes: 1 }],
    ['a file nobody can tell the owner of', { place: MERGE_MARKS, copies: 1, writes: 1 }],
    [
      'contracts of a diagram outside the project',
      { place: fileOf({ e1: [createCall('c1', 'nobody')] }, 'sch_nobody'), copies: 1, writes: 1 },
    ],
  ])('%s in their place', async (_, { place, copies, writes }) => {
    const room = await refuseThenUndo({
      part: 'contracts',
      files: { [CONTRACTS_PATH_X]: NEWER_CONTRACTS },
    });

    await lay(room, { [CONTRACTS_PATH_X]: place });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.titles()).toEqual({ e1: ['c1'] });
    expect(await room.copies()).toEqual(copies === 0 ? [] : [latin(place ?? '')]);
    expect(room.bars()).toHaveLength(copies);
    expect(writesOf(room, CONTRACTS_PATH_X)).toBe(writes);
    await expectClosesQuietly(room);
  });

  it('with none left in the window: the newer file is not even asked about', async () => {
    const room = await enterRoom({ file: null });

    await lay(room, { [CONTRACTS_PATH_X]: NEWER_CONTRACTS });

    room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('c1') });
    await room.save();
    expect(toldBy(room)).toEqual(refusedWith('newer_version', CONTRACTS_PATH_X));
    undo(room);
    expect(shownTitles(room)).toEqual([]);
    expect(toldBy(room)).toEqual(refusedWith('newer_version', CONTRACTS_PATH_X));
    room.calls.log = [];
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(room.onContractsPath()).toEqual([]);
    expect(await room.disk()).toBe(latin(NEWER_CONTRACTS));
  });
});

/** A step that is on the disk already, so that "Undo" goes below what is saved. */
async function saveStep(part: EditedPart): Promise<Room> {
  const room = await enterRoom();

  editPart(room, part, 'step');
  await room.save();
  expect(room.status()).toBe('saved');

  return room;
}

const EDITS: [string, { part: EditedPart; act: (room: Room) => void }][] = [
  [
    'the sheet: another node is renamed',
    { part: 'sheet', act: (room) => nameNode(room, 'new', 'n_2') },
  ],
  ['the sheet: "Redo"', { part: 'sheet', act: redo }],
  ['the sheet: a saved step is undone too', { part: 'sheet', act: undo }],
  [
    'the contracts: another one is added',
    {
      part: 'contracts',
      act: (room) =>
        room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('c9') }),
    },
  ],
  ['the contracts: "Redo"', { part: 'contracts', act: redo }],
  ['the contracts: a saved step is undone too', { part: 'contracts', act: undo }],
];

describe('a new edit after the refusal is an ordinary save', () => {
  it.each(EDITS)('%s', async (_, { part, act }) => {
    const room = await saveStep(part);
    const isSheet = part === 'sheet';
    const place = isSheet ? SHEET : CONTRACTS_PATH_X;

    await refuseThenUndo({
      part,
      files: { [place]: isSheet ? OTHER_SHEET : OTHER_CONTRACTS },
      room,
    });
    await lay(room, { [place]: null });
    act(room);
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await writtenNames(room)).toEqual(shownNames(room));
    expect(await room.titles()).toEqual({ e1: shownTitles(room) });
    expect(await room.copies()).toEqual([]);
  });

  it('the sheet goes to the disk while somebody else lies in place of the contracts', async () => {
    const room = await refuseThenUndo({
      part: 'contracts',
      files: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS },
    });

    nameNode(room, 'renamed');
    await room.save();

    expect((await writtenNames(room))[0]).toBe('renamed');
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', CONTRACTS_PATH_X));
    expect(room.open().persistence.failure?.isContractsOnly).toBe(true);
    expect(await room.disk()).toBe(latin(OTHER_CONTRACTS));
  });

  it('the contracts do not go beside somebody else in place of the sheet', async () => {
    const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET } });
    const files = await room.world.snap();

    room.title('mine');
    await room.save();

    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    expect(await room.world.snap()).toEqual(files);
  });
});
