// @vitest-environment node
// What else may happen to a file with a key written twice before the first write over it.
import { afterEach, describe, expect, it } from 'vitest';
import { buildFixture } from '@tests/fixtures/performance/generate-contracts';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { Calls, waitUntil } from '@tests/editor/stale-project/orphan/room';
import { handsOf, openRoom } from '@tests/editor/stale-project/orphan/room/window';
import {
  CONTRACTS_PATH_X,
  OWN,
  SCHEMA_X,
  SCHEMA_Z,
  cleanUp,
  createCall,
  createRoom,
  enterRoom,
  expectCopies,
  expectQuiet,
  fileOf,
  latin,
  putTheirs,
  saveTitle,
  seenOf,
  takeJournal,
} from '@tests/editor/contracts-outside/support';
import type { Room } from '@tests/editor/contracts-outside/support';
import { TWICE, entryTwice, swap } from './files';

afterEach(cleanUp);

const COPIED = { files: [TWICE], reasons: ['repeated key'] };

/** A file of an older version needs a migration, and there is none yet: it cannot be read. */
const OLDER = swap(TWICE, '"formatVersion": 1', '"formatVersion": 0');

describe('the view is left and entered again before the first write', () => {
  it('the file is still copied', async () => {
    const room = await enterRoom({ file: TWICE });

    room.leave();
    await room.enter();
    await saveTitle(room, 'mine');

    await expectCopies(room, { ...COPIED, title: 'mine' });
  });

  it('a clean file came between the entries: nothing is read and copied', async () => {
    const room = await enterRoom({ file: TWICE });

    room.leave();
    await putTheirs(room, fileOf(OWN));
    await room.enter();
    takeJournal(room);
    await saveTitle(room, 'mine');

    expect(takeJournal(room)).toBe('mark write mark');
    await expectQuiet(room, 'mine');
  });

  it('a key twice came between the entries', async () => {
    const room = await enterRoom();

    room.leave();
    await putTheirs(room, TWICE);
    await room.enter();
    await saveTitle(room, 'mine');

    await expectCopies(room, { ...COPIED, title: 'mine' });
  });

  it('the project is opened anew after an entry with no edit', async () => {
    const room = await enterRoom({ file: TWICE });

    await room.restart();
    expect(await room.disk()).toBe(latin(TWICE));
    await room.enter();
    await saveTitle(room, 'mine');

    await expectCopies(room, { ...COPIED, title: 'mine' });
  });
});

describe('the edit is not of a title', () => {
  it('the edge is deleted: the file is left, a contract of another edge copies it', async () => {
    const room = await enterRoom({ file: TWICE, sheet: ['e1', 'e3'] });

    room.remove('e1');
    await room.save();
    expect({ disk: await room.disk(), seen: await seenOf(room) }).toEqual({
      disk: latin(TWICE),
      seen: { copies: [], bars: [], named: [] },
    });
    room.dispatch({ type: 'addContract', edgeId: 'e3', contract: createCall('c3') });
    await room.save();

    expect(await seenOf(room)).toEqual({
      copies: [latin(TWICE)],
      bars: ['repeated key'],
      named: [latin(TWICE)],
    });
  });

  it('only the sheet is changed: the contracts file is left, the edit after it copies', async () => {
    const room = await enterRoom({ file: TWICE });

    room.dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x: 40, y: 40 }] });
    await room.save();
    expect({ disk: await room.disk(), seen: await seenOf(room) }).toEqual({
      disk: latin(TWICE),
      seen: { copies: [], bars: [], named: [] },
    });
    await saveTitle(room, 'mine');

    await expectCopies(room, { ...COPIED, title: 'mine' });
  });

  it('an edit is undone after the write: no second copy', async () => {
    const room = await enterRoom({ file: TWICE });

    await saveTitle(room, 'mine');
    room.editor().undo();
    await room.save();

    await expectCopies(room, { ...COPIED, title: 'c1' });
  });
});

it('the diagram is deleted: its files go as those of any diagram', async () => {
  const outcomes = [];

  for (const file of [TWICE, fileOf(OWN)]) {
    const room = await createRoom({ file });

    expect(await room.session.remove(SCHEMA_X.id)).toMatchObject({ ok: true });
    outcomes.push({ left: await room.world.names(), bars: room.bars() });
  }

  expect(outcomes[0]).toEqual(outcomes[1]);
  expect(outcomes[0]?.left).not.toContain('x.contracts.json');
});

it('a file of an older version cannot be read: copied as before, for the reason of its twin', async () => {
  const reasons = [];

  for (const file of [OLDER, swap(fileOf(OWN), '"formatVersion": 1', '"formatVersion": 0')]) {
    const room = await enterRoom();

    await putTheirs(room, file);
    await saveTitle(room, 'mine');
    const { copies, bars } = await seenOf(room);

    expect(copies).toEqual([latin(file)]);
    reasons.push(bars);
  }

  expect(reasons).toEqual([['changed'], ['changed']]);
});

describe('a second window writes the file between the entry and the first write', () => {
  async function twoWindows() {
    const room = await enterRoom({ file: TWICE });
    const view = await openRoom({
      world: room.world,
      disk: new NodeFsAdapter(),
      calls: new Calls(),
      shown: [],
      isAutosaveOn: false,
    });
    const other = handsOf(view);

    await other.enter();

    return { room, other };
  }

  it('its own edit: each file written over has one copy, each window tells its own reason', async () => {
    const { room, other } = await twoWindows();

    other.title('second window');
    await other.save();
    const written = await room.world.get(CONTRACTS_PATH_X);

    expect(other.notice()).toMatchObject({ kind: 'contractsAside', hasRepeatedKey: true });
    await saveTitle(room, 'mine');

    expect((await room.copies()).sort()).toEqual([latin(TWICE), latin(written)].sort());
    expect((await seenOf(room)).bars).toEqual(['changed']);
    expect(await room.titles()).toEqual({ e1: ['mine'] });
  });

  it('an edit and its undo: the file is what the first window read, no second copy', async () => {
    const { room, other } = await twoWindows();

    other.title('second window');
    await other.save();
    other.editor().undo();
    await other.save();
    await saveTitle(room, 'mine');

    expect(await room.copies()).toEqual([latin(TWICE)]);
    expect(room.bars()).toEqual([]);
    expect(await room.titles()).toEqual({ e1: ['mine'] });
  });
});

describe('the person goes away right after the edit', () => {
  it.each<[string, (room: Room) => void]>([
    ['to another diagram', (room) => room.session.select(SCHEMA_Z.id)],
    ['to the list of projects', (room) => room.session.leave()],
  ])('%s: the copy is made', async (_what, go) => {
    const room = await enterRoom({ file: TWICE, autosave: true });

    room.title('mine');
    go(room);
    await waitUntil(async () => expect(await room.titles()).toEqual({ e1: ['mine'] }));

    expect(await room.copies()).toEqual([latin(TWICE)]);
  });
});

it('a file of 12 MB, the last contract has a key twice: one copy, then plain autosaves', async () => {
  const { schema, contracts } = buildFixture('PERF500-C', SCHEMA_X.id);
  const clean = contracts ?? '';
  const at = clean.lastIndexOf('"id": "c_');
  const file = `${clean.slice(0, at)}"id": "lost", ${clean.slice(at)}`;
  const room = await enterRoom({
    file,
    autosave: true,
    first: ({ put }) => put(SCHEMA_X.file, schema),
  });
  const seen: string[] = [];

  for (const title of ['one', 'two']) {
    room.title(title, 'e_000', 'c_000_0');
    await waitUntil(() => expect(room.status()).toBe('saved'));
    await room.settled();
    seen.push(takeJournal(room));
  }

  expect(seen).toEqual(['mark read list copy mark write mark', 'mark write mark']);
  // Not `toEqual`: a difference of 12 MB is not to be printed
  const copies = await room.copies();

  expect({ copyCount: copies.length, isSame: copies[0] === latin(file) }).toEqual({
    copyCount: 1,
    isSame: true,
  });
  expect((await seenOf(room)).bars).toEqual(['repeated key']);
}, 60_000);

it('a repeat of another program over the write of the window is a file of its own', async () => {
  const room = await enterRoom({ file: TWICE });

  await saveTitle(room, 'mine');
  const mine = await room.world.get(CONTRACTS_PATH_X);
  const merged = entryTwice(mine, JSON.stringify([createCall('merged')]));

  await putTheirs(room, merged);
  await saveTitle(room, 'again');

  await expectCopies(room, {
    files: [TWICE, merged],
    reasons: ['repeated key', 'repeated key'],
    title: 'again',
  });
});
