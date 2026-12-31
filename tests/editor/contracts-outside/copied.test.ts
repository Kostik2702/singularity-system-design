// @vitest-environment node
// What another program wrote into the contracts file while the view is open is copied before it is written over.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  OWN,
  SCHEMA_X,
  answerMark,
  breakMark,
  cleanUp,
  createCall,
  createRoom,
  enterRoom,
  expectCopies,
  expectQuiet,
  fileOf,
  putTheirs,
  rewrite,
  saveTitle,
  takeJournal,
  theirs,
  touch,
} from './support';
import type { Edges, Room } from './support';

afterEach(cleanUp);

const CHANGED = { e1: [createCall('c1', 'theirs')] };

describe('an unknown content is copied before the first write of the window', () => {
  it.each<[string, Edges, string]>([
    ['the contract of the edge is changed', CHANGED, 'changed'],
    ['a contract of another edge of the diagram', { ...OWN, e3: [createCall('c3')] }, 'changed'],
    ['contracts of an edge that is not there', { ...OWN, e2: [createCall('c2')] }, 'dropped edges'],
    ['both at once', { ...CHANGED, e2: [createCall('c2')] }, 'dropped edges'],
  ])('%s', async (_what, edges, reason) => {
    const room = await enterRoom({ sheet: ['e1', 'e3'] });
    const file = fileOf(edges);

    await putTheirs(room, file);
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [file], reasons: [reason], title: 'mine' });
  });

  it('a BOM and CRLF are in the copy to the byte', async () => {
    const room = await enterRoom();
    const file = `\uFEFF${theirs('їжак').replaceAll('\n', '\r\n')}`;

    await putTheirs(room, file);
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [file], reasons: ['changed'], title: 'mine' });
  });
});

it('contracts of an edge deleted in this session are no contracts of an edge that is not there', async () => {
  const both: Edges = { ...OWN, e3: [createCall('c3')] };
  const room = await enterRoom({ sheet: ['e1', 'e3'], file: both });
  const file = fileOf({ ...both, e1: [createCall('c1', 'theirs')] });

  room.remove('e3');
  await room.save();
  await putTheirs(room, file);
  await saveTitle(room, 'mine');

  await expectCopies(room, { files: [file], reasons: ['changed'], title: 'mine' });
});

describe('what was seen past the window does not become known', () => {
  const exportNow = (room: Room) => room.open().contracts.readForExport();

  it.each<[string, () => Promise<Room>]>([
    [
      'the export read it before the entry',
      async () => {
        const room = await createRoom({ file: theirs('first') });

        expect(await exportNow(room)).toMatchObject({ ok: true });
        await room.enter();

        return room;
      },
    ],
    [
      'the entry was cancelled while the file was read',
      async () => {
        const room = await createRoom({ file: OWN });

        room.calls.before('readText', CONTRACTS_PATH_X, () => room.leave());
        await room.enter();
        expect(room.phase()).toBe('unloaded');
        await putTheirs(room, theirs('first'));
        await room.enter();

        return room;
      },
    ],
    [
      'the export read it from the view',
      async () => {
        const room = await enterRoom();

        await putTheirs(room, theirs('first'));
        await exportNow(room);

        return room;
      },
    ],
    [
      'the file changed twice',
      async () => {
        const room = await enterRoom();

        await putTheirs(room, theirs('first'));

        return room;
      },
    ],
  ])('%s', async (_what, prepare) => {
    const room = await prepare();
    const last = theirs('second');

    await putTheirs(room, last);
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [last], reasons: ['changed'], title: 'mine' });
  });
});

describe('a difference that is easy to miss is copied', () => {
  const PAIR: Edges = { e1: [createCall('c1'), createCall('c5')] };
  const fileWith = (extra: object) => fileOf(PAIR, SCHEMA_X.id, extra);

  it.each<[string, string]>([
    ['an unknown key at the top', fileWith({ 'x-team': 1 })],
    [
      'the contracts of the edge changed places',
      fileOf({ e1: [createCall('c5'), createCall('c1')] }),
    ],
    [
      'an unknown key of a contract',
      fileOf({ e1: [{ ...createCall('c1'), 'x-note': 'n' }, createCall('c5')] }),
    ],
    ['one contract is gone', fileOf({ e1: [createCall('c1')] })],
    ['every contract is gone', fileOf({})],
    [
      'a number with more digits',
      fileWith({ 'x-n': 1 }).replace('"x-n": 1', '"x-n": 1.00000000000000000001'),
    ],
  ])('%s', async (_what, file) => {
    const room = await enterRoom({ file: PAIR });

    await putTheirs(room, file);
    room.title('mine');
    await room.save();

    expect(await room.copies()).toEqual([Buffer.from(file).toString('latin1')]);
    expect(room.bars()).toMatchObject([{ isChanged: true }]);
  });
});

describe('what says the same is not copied', () => {
  const turnKeys = (_key: string, value: unknown): unknown =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse())
      : value;

  it.each<[string, (room: Room) => Promise<unknown>]>([
    ['only the time of the file changed', touch],
    ['the file is replaced by an equal one', (room) => rewrite(room, (text) => text)],
    [
      'the edges and the keys changed places',
      (room) => rewrite(room, (text) => JSON.stringify(JSON.parse(text, turnKeys), null, 2)),
    ],
    [
      'other places of the keys and other spaces at once',
      (room) => rewrite(room, (text) => JSON.stringify(JSON.parse(text, turnKeys), null, '\t')),
    ],
    ['no spaces', (room) => rewrite(room, (text) => JSON.stringify(JSON.parse(text)))],
    ['CRLF', (room) => rewrite(room, (text) => text.replaceAll('\n', '\r\n'))],
    ['a BOM', (room) => rewrite(room, (text) => `\uFEFF${text}`)],
    [
      'an empty list of an edge that is not there',
      (room) => rewrite(room, (text) => text.replace('"edges": {', '"edges": { "e2": [],')),
    ],
    [
      'changed and put back',
      async (room) => {
        const text = await room.world.get(CONTRACTS_PATH_X);

        await putTheirs(room);
        await putTheirs(room, text);
      },
    ],
    [
      'the very content that will be written',
      (room) => rewrite(room, (text) => text.replace('"one"', '"two"')),
    ],
  ])('%s', async (_what, change) => {
    const room = await enterRoom({ sheet: ['e1', 'e3'], file: { ...OWN, e3: [createCall('c3')] } });

    await saveTitle(room, 'one');
    await change(room);
    takeJournal(room);
    await saveTitle(room, 'two');

    expect(takeJournal(room)).toBe('mark read mark write mark');
    await expectQuiet(room, 'two');
  });
});

describe('a storage that gives no mark', () => {
  it.each<[string, () => void]>([
    ['the mark is null', () => answerMark(() => null)],
    ['the mark is refused', breakMark],
  ])('%s', async (_what, lose) => {
    const room = await enterRoom();

    lose();
    await saveTitle(room, 'one');

    expect(takeJournal(room)).toBe('mark read write mark');
    await expectQuiet(room, 'one');
    await putTheirs(room);
    await saveTitle(room, 'two');

    expect(takeJournal(room)).toBe('mark read list copy write mark');
    await expectCopies(room, { files: [theirs()], reasons: ['changed'], title: 'two' });
  });

  it('a mark of the time and the size alone tells a change of the same length', async () => {
    const room = await enterRoom();

    answerMark(() => '1:10');
    await saveTitle(room, 'mine 1');
    await putTheirs(room, theirs('mine 9'));
    answerMark(() => '2:10');
    await saveTitle(room, 'mine 2');

    await expectCopies(room, { files: [theirs('mine 9')], reasons: ['changed'], title: 'mine 2' });
  });
});
