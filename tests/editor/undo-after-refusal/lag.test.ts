// @vitest-environment node
// "Undo" came while a write that passed was under way: the disk is ahead of the window, and the window remembers it
// through every refusal, so that the undone edit never stays on the disk under the word "saved".
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  GIT_SHEET,
  NAMES,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  PLACES,
  SAVED,
  SHEET,
  cleanUp,
  createCall,
  editPart,
  enterRoom,
  expectClosesQuietly,
  latin,
  lay,
  nameNode,
  refusedWith,
  refuseThenUndo,
  shownTitles,
  toldBy,
  undo,
  writtenNames,
} from './support';
import type { EditedPart, Room } from './support';

afterEach(cleanUp);

const FOREIGN: Record<EditedPart, string> = { sheet: OTHER_SHEET, contracts: OTHER_CONTRACTS };

interface Lag {
  part: EditedPart;
  /** Where somebody else lies when the window writes again. */
  at: EditedPart;
  /** The first contract of the edge: after "Undo" there is none. */
  isFirst?: boolean;
}

/**
 * One "Save": the write of the edit passes and is undone meanwhile, the next one of the same save meets somebody else.
 * Returns what lay in that place.
 */
async function lagBehind(room: Room, { part, at, isFirst }: Lag): Promise<string> {
  let own = '';

  if (isFirst) {
    room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('c1') });
  } else {
    editPart(room, part, 'undone');
  }

  room.calls.before('writeText', PLACES[part], () => {
    undo(room);

    // The first call of the next write that looks at the pair
    room.calls.before('readBytes', SHEET, async () => {
      own = await room.world.get(PLACES[at]);
      await room.world.put(PLACES[at], FOREIGN[at]);
    });
  });

  await room.save();
  expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', PLACES[at]));

  return own;
}

describe('the files come back with the undone edit inside: "Save" writes the window', () => {
  it.each<[string, Lag & { refusals: number }]>([
    ['the sheet, refused once', { part: 'sheet', at: 'sheet', refusals: 1 }],
    ['the sheet, refused twice', { part: 'sheet', at: 'sheet', refusals: 2 }],
    ['the contracts, refused once', { part: 'contracts', at: 'contracts', refusals: 1 }],
    ['the contracts, refused twice', { part: 'contracts', at: 'contracts', refusals: 2 }],
    ['the contracts, refused for the sheet', { part: 'contracts', at: 'sheet', refusals: 1 }],
    ['the contracts, twice for the sheet', { part: 'contracts', at: 'sheet', refusals: 2 }],
  ])('%s', async (_, { refusals, ...lag }) => {
    const room = await enterRoom();
    const own = await lagBehind(room, lag);

    for (let i = 1; i < refusals; i += 1) {
      await room.save();
      expect(room.status()).toBe('error');
    }

    await lay(room, { [PLACES[lag.at]]: own });
    const undone = await room.world.get(PLACES[lag.part]);

    expect(undone).toContain('undone');
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await writtenNames(room)).toEqual(NAMES);
    expect(await room.titles()).toEqual({ e1: ['c1'] });
    expect(await room.copies()).toEqual([]);
    await expectClosesQuietly(room);
  });

  it.each(['contracts', 'sheet'] as const)(
    'the first contract of an edge, refused by a file in place of the %s',
    async (at) => {
      const room = await enterRoom({ file: null });
      const own = await lagBehind(room, { part: 'contracts', at, isFirst: true });

      expect(shownTitles(room)).toEqual([]);
      await lay(room, { [PLACES[at]]: own });
      expect(await room.titles()).toEqual({ e1: ['c1'] });
      await room.save();

      expect(toldBy(room)).toEqual(SAVED);
      expect(Object.values(await room.titles()).flat()).toEqual([]);
      expect(await room.copies()).toEqual([]);
    },
  );
});

it('a sheet that is ahead and then found missing by the contracts is written as usual', async () => {
  const room = await enterRoom();
  let own = '';

  nameNode(room, 'undone');

  room.calls.before('writeText', SHEET, () => {
    undo(room);

    // The next write of the sheet cannot read; the contracts edited meanwhile find no sheet at all
    room.calls.before('readBytes', SHEET, () => {
      room.title('mine');

      room.calls.before('readBytes', SHEET, async () => {
        own = await room.world.get(SHEET);
        await lay(room, { [SHEET]: null, [CONTRACTS_PATH_X]: null });
      });

      throw new Error('broken disk');
    });
  });

  await room.save();
  expect(room.status()).toBe('error');
  expect(own).toContain('undone');
  await lay(room, { [SHEET]: own });
  await room.save();

  expect(toldBy(room)).toEqual(SAVED);
  expect(await writtenNames(room)).toEqual(NAMES);
  expect(await room.titles()).toEqual({ e1: ['mine'] });
});

describe('nothing of the window is on the disk ahead of it', () => {
  it('a sheet that was only found there stays as it lies', async () => {
    const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET } });

    await lay(room, { [SHEET]: GIT_SHEET });

    // Moved and retitled before the disk answers; the save goes on, so its next write is refused with `io`
    room.calls.before('readBytes', SHEET, () => {
      room.title('mine');
      nameNode(room, 'moved', 'n_2');
      room.calls.failNext('readBytes', SHEET);
    });

    await room.save();
    expect(await room.disk(SHEET)).toBe(latin(GIT_SHEET));
    undo(room);
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.disk(SHEET)).toBe(latin(GIT_SHEET));
    expect(await room.titles()).toEqual({ e1: ['mine'] });
  });

  it('a write that passed with no "Undo" ends it', async () => {
    const room = await enterRoom();

    nameNode(room, 'undone');
    room.calls.before('writeText', SHEET, () => undo(room));
    await room.save();
    expect(toldBy(room)).toEqual(SAVED);
    expect(await writtenNames(room)).toEqual(NAMES);
    await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET }, room });
    await lay(room, { [SHEET]: GIT_SHEET });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.disk(SHEET)).toBe(latin(GIT_SHEET));
  });

  it('"Redo" after the lag: the edit is written over what came back, with no copy', async () => {
    const room = await enterRoom();
    const own = await lagBehind(room, { part: 'contracts', at: 'contracts' });

    room.editor().redo();
    await lay(room, { [CONTRACTS_PATH_X]: own });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.titles()).toEqual({ e1: ['undone'] });
    expect(await room.copies()).toEqual([]);
  });
});
