// @vitest-environment node
// An edge is turned round, which changes the sheet and the contracts together, and somebody else lies in one of the
// places.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  SAVED,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  cleanUp,
  enterRoom,
  expectClosesQuietly,
  latin,
  lay,
  nameNode,
  question,
  refusedWith,
  reverse,
  sourceOfEdge,
  toldBy,
  undo,
  waitUntil,
  writtenNames,
} from './support';
import type { Room } from './support';

const AWAITS_OF_ENDLESS_SAVE = 100_000;

/**
 * A save that waits for one finished promise again and again never gives the turn back, so the time limit of a test
 * does not stop it. Every `await` reads `constructor` of its promise: too many of them end with an error.
 */
function forbidEndlessSave(): void {
  let awaitCount = 0;

  Object.defineProperty(Promise.prototype, 'constructor', {
    configurable: true,
    get() {
      awaitCount += 1;

      if (awaitCount > AWAITS_OF_ENDLESS_SAVE) {
        awaitCount = 0;

        throw new Error('the save never ends');
      }

      return Promise;
    },
  });
}

function allowEndlessSave(): void {
  Object.defineProperty(Promise.prototype, 'constructor', {
    configurable: true,
    writable: true,
    value: Promise,
  });
}

beforeEach(forbidEndlessSave);
afterEach(allowEndlessSave);
afterEach(cleanUp);

async function sideOnDisk(room: Room): Promise<object | undefined> {
  const doc = JSON.parse(await room.world.get(CONTRACTS_PATH_X)) as {
    edges: Record<string, { responsibility: object }[]>;
  };

  return doc.edges.e1?.[0]?.responsibility;
}

/** "Don't save" of the question about another diagram goes through. */
async function leaveUnsaved(room: Room): Promise<void> {
  room.session.select(SCHEMA_Z.id);
  await waitUntil(() => expect(question(room)).not.toBeNull());
  expect(question(room)?.hasHalfSavedLink ?? false).toBe(false);
  room.session.answerLeave('discard');
  await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
}

/**
 * One "Save": the contracts of the step pass and the step is undone meanwhile; the next write of the same save meets
 * somebody else in place of them. Returns the contracts it left there: turned round.
 */
async function undoDuringWrite(room: Room): Promise<string> {
  let turned = '';

  await reverse(room);

  room.calls.before('writeText', CONTRACTS_PATH_X, () => {
    undo(room);

    // The first call of the next write that looks at the pair
    room.calls.before('readBytes', SHEET, async () => {
      expect(await sideOnDisk(room)).toEqual({ to: 'A' });
      turned = await room.world.get(CONTRACTS_PATH_X);
      await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    });
  });

  await room.save();
  expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', CONTRACTS_PATH_X));
  expect(await sourceOfEdge(room)).toBe('n_1');

  return turned;
}

describe('neither half was written, and the step is undone', () => {
  it.each([
    ['the contracts', { place: CONTRACTS_PATH_X, file: OTHER_CONTRACTS }],
    ['the sheet', { place: SHEET, file: OTHER_SHEET }],
  ])('somebody else in place of %s: "Don\'t save" is there', async (_, { place, file }) => {
    const room = await enterRoom();

    await lay(room, { [place]: file });
    const files = await room.world.snap();

    await reverse(room);
    await room.save();
    undo(room);
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', place));
    await leaveUnsaved(room);

    expect(await room.world.snap()).toEqual(files);
  });

  it('a repeated "Save" of refused contracts does not write the sheet alone', async () => {
    const room = await enterRoom();
    const own = await room.world.get(SHEET);

    await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    await reverse(room);
    await room.save();
    await room.save();

    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', CONTRACTS_PATH_X));
    expect(await room.disk(SHEET)).toBe(latin(own));
    expect(await room.disk()).toBe(latin(OTHER_CONTRACTS));
  });
});

describe('the contracts of the step are on the disk, the sheet is not', () => {
  it('contracts edited during their write and then refused hold the sheet back', async () => {
    const room = await enterRoom();
    const own = await room.world.get(SHEET);

    await reverse(room);

    room.calls.before('writeText', CONTRACTS_PATH_X, () => {
      room.title('mine');
      room.calls.before('readBytes', SHEET, () =>
        lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS }),
      );
    });

    await room.save();

    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', CONTRACTS_PATH_X));
    expect(await room.disk(SHEET)).toBe(latin(own));
    expect(await room.disk()).toBe(latin(OTHER_CONTRACTS));
  });

  it('refused contracts do not keep the sheet from the disk', async () => {
    const room = await enterRoom();

    room.calls.failNext('writeText', SHEET);
    await reverse(room);
    await room.save();
    expect(await sideOnDisk(room)).toEqual({ to: 'A' });
    expect(await sourceOfEdge(room)).toBe('n_1');
    await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    room.title('mine');
    await room.save();
    undo(room);
    await room.save();

    expect(await sourceOfEdge(room)).toBe('n_2');
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', CONTRACTS_PATH_X));
    expect(await room.disk()).toBe(latin(OTHER_CONTRACTS));
    await leaveUnsaved(room);
  });

  it('the step is undone and the sheet comes back: the contracts turn back with it', async () => {
    const room = await enterRoom();
    const own = await room.world.get(SHEET);

    room.calls.before('writeText', CONTRACTS_PATH_X, () =>
      room.calls.before('readBytes', SHEET, () => room.world.put(SHEET, OTHER_SHEET)),
    );

    await reverse(room);
    await room.save();
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    expect(await sideOnDisk(room)).toEqual({ to: 'A' });
    undo(room);
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    await lay(room, { [SHEET]: own });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await sideOnDisk(room)).toEqual({ from: 'A' });
    expect(await room.disk(SHEET)).toBe(latin(own));
    expect(await room.copies()).toEqual([]);
  });
});

describe('the step is undone while its contracts are being written, then somebody else lies in their place', () => {
  const MENDED: [string, { isReturned: boolean }][] = [
    ['the foreign file is taken away', { isReturned: false }],
    ['the contracts turned round come back', { isReturned: true }],
  ];

  it.each(MENDED)('%s: the contracts turn back', async (_, { isReturned }) => {
    const room = await enterRoom();
    const own = await room.world.get(SHEET);
    const turned = await undoDuringWrite(room);

    await lay(room, { [CONTRACTS_PATH_X]: isReturned ? turned : null });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await sideOnDisk(room)).toEqual({ from: 'A' });
    expect(await room.disk(SHEET)).toBe(latin(own));
    expect(await room.copies()).toEqual([]);
    await expectClosesQuietly(room);
  });

  it.each(MENDED)('%s: an edit of the sheet is written too', async (_, { isReturned }) => {
    const room = await enterRoom();
    const turned = await undoDuringWrite(room);

    nameNode(room, 'mine');
    await room.save();
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', CONTRACTS_PATH_X));
    await lay(room, { [CONTRACTS_PATH_X]: isReturned ? turned : null });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await writtenNames(room)).toEqual(['mine', 'Ledger', 'Books']);
    expect(await sourceOfEdge(room)).toBe('n_1');
    expect(await sideOnDisk(room)).toEqual({ from: 'A' });
    await expectClosesQuietly(room);
  });

  it('the error stands while the foreign file lies there', async () => {
    const room = await enterRoom();

    await undoDuringWrite(room);
    const files = await room.world.snap();

    for (let i = 0; i < 2; i += 1) {
      await room.save();
      expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', CONTRACTS_PATH_X));
    }

    expect(await room.world.snap()).toEqual(files);
    expect(await room.disk()).toBe(latin(OTHER_CONTRACTS));
  });

  it('the half that was written closes the way out through "Don\'t save"', async () => {
    const room = await enterRoom();

    await undoDuringWrite(room);
    const files = await room.world.snap();

    room.session.select(SCHEMA_Z.id);
    await waitUntil(() => expect(question(room)?.hasHalfSavedLink).toBe(true));
    room.session.answerLeave('discard');

    expect(question(room)?.hasHalfSavedLink).toBe(true);
    expect(room.open().schemaId).toBe(SCHEMA_X.id);
    expect(await room.world.snap()).toEqual(files);
  });
});
