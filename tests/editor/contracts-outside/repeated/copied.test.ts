// @vitest-environment node
// A key written twice in the contracts file: the application reads the last entry, so the file is copied before the
// first write over it, whether it lay there before the entry or came later.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  COPY_PATH,
  OWN,
  SCHEMA_X,
  SCHEMA_Z,
  addContract,
  breakMark,
  cleanUp,
  createCall,
  createRoom,
  enterRoom,
  expectCopies,
  fileOf,
  latin,
  overRemnant,
  putTheirs,
  reverse,
  saveTitle,
  seenOf,
  sourceOfEdge,
  takeJournal,
} from '@tests/editor/contracts-outside/support';
import type { Room, RoomOptions } from '@tests/editor/contracts-outside/support';
import { REPEATS, TWICE, entryTwice, swap } from './files';

afterEach(cleanUp);

const FIRST_WRITE = 'mark read list copy mark write mark';
const NEXT_WRITE = 'mark write mark';

describe('the files of this suite', () => {
  it.each(REPEATS)('%s: the last entries are what the window knows', (_what, file) => {
    expect(JSON.parse(file.repeated)).toEqual(JSON.parse(file.clean));
    expect(file.repeated).not.toBe(file.clean);
  });
});

describe('another program writes a key twice while the view is open', () => {
  it.each(REPEATS)('%s: copied by the first edit', async (_what, { clean, repeated }) => {
    const room = await enterRoom({ file: clean });

    await putTheirs(room, repeated);
    await saveTitle(room, 'mine');

    expect(takeJournal(room)).toBe(FIRST_WRITE);
    await expectCopies(room, { files: [repeated], reasons: ['repeated key'], title: 'mine' });
  });
});

/** The entry shows the last entries and leaves the file, its time too, in silence. */
async function expectSilentEntry(room: Room, file: string): Promise<void> {
  const mark = () => room.world.inner.fileMark?.(room.world.path(CONTRACTS_PATH_X));
  const before = await mark();

  await room.enter();

  expect(room.editor().contracts).toMatchObject({
    kind: 'ready',
    doc: { schemaId: SCHEMA_X.id, edges: { e1: [{ id: 'c1', title: 'c1' }] } },
  });
  expect(room.onContractsPath().filter((call) => call.startsWith('write'))).toEqual([]);
  expect({ disk: await room.disk(), mark: await mark(), shown: room.shown }).toEqual({
    disk: latin(file),
    mark: before,
    shown: [],
  });
}

describe('a file with a key twice lay there before the entry', () => {
  it.each(REPEATS)('%s: shown in silence, copied by the first edit', async (_what, file) => {
    const room = await createRoom({ file: file.repeated });

    await expectSilentEntry(room, file.repeated);
    takeJournal(room);
    await saveTitle(room, 'mine');

    expect(takeJournal(room)).toBe(FIRST_WRITE);
    await expectCopies(room, { files: [file.repeated], reasons: ['repeated key'], title: 'mine' });
  });

  it('with a BOM and CRLF: copied to the byte', async () => {
    const file = `\uFEFF${TWICE.replaceAll('\n', '\r\n')}`;
    const room = await createRoom({ file });

    await expectSilentEntry(room, file);
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [file], reasons: ['repeated key'], title: 'mine' });
  });

  it('with no marks of files: copied once', async () => {
    breakMark();
    const room = await enterRoom({ file: TWICE });

    await saveTitle(room, 'one');
    await saveTitle(room, 'two');

    await expectCopies(room, { files: [TWICE], reasons: ['repeated key'], title: 'two' });
  });
});

describe('one copy for one file written over', () => {
  it.each([
    ['lay there before the entry', { file: TWICE, comes: null }],
    ['came while the view was open', { file: fileOf(OWN), comes: TWICE }],
  ])('%s: three edits, then the file is put back', async (_what, { file, comes }) => {
    const room = await enterRoom({ file });
    const seen: string[] = [];

    if (comes !== null) {
      await putTheirs(room, comes);
    }

    for (const title of ['one', 'two', 'three']) {
      await saveTitle(room, title);
      seen.push(takeJournal(room));
    }

    expect(seen).toEqual([FIRST_WRITE, NEXT_WRITE, NEXT_WRITE]);
    await expectCopies(room, { files: [TWICE], reasons: ['repeated key'], title: 'three' });
    await putTheirs(room, TWICE);
    await saveTitle(room, 'four');

    expect(takeJournal(room)).toBe(FIRST_WRITE);
    await expectCopies(room, {
      files: [TWICE, TWICE],
      reasons: ['repeated key', 'repeated key'],
      title: 'four',
    });
  });
});

const WITH_E2 = fileOf({ ...OWN, e2: [createCall('c2')] });
const E2_IN_FIRST = swap(
  fileOf(OWN),
  '"edges":',
  `"edges": { "e2": ${JSON.stringify([createCall('c2')])} }, "edges":`,
);
const THEIRS_TWICE = entryTwice(fileOf({ e1: [createCall('c1', 'theirs')] }));
const TWICE_OF_OTHER = swap(
  fileOf({ z1: [createCall('z')] }, SCHEMA_Z.id),
  '"z1":',
  '"z1": [{ "id": "lost" }], "z1":',
);
const TWICE_OF_NOBODY = entryTwice(fileOf(OWN, 'sch_nobody'));

describe('several reasons for a copy: one is told', () => {
  it.each<[string, { options: RoomOptions; comes: string | null; reason: string }]>([
    [
      'before the entry, with contracts of an edge that is not there',
      { options: { file: entryTwice(WITH_E2) }, comes: null, reason: 'repeated key' },
    ],
    [
      'before the entry, contracts of another edge in the lost entry alone',
      { options: { file: E2_IN_FIRST }, comes: null, reason: 'repeated key' },
    ],
    [
      'later, another content',
      { options: { file: OWN }, comes: THEIRS_TWICE, reason: 'repeated key' },
    ],
    [
      'later, another content and contracts of an edge that is not there',
      {
        options: { file: OWN },
        comes: entryTwice(fileOf({ e1: [createCall('c1', 'theirs')], e2: [createCall('c2')] })),
        reason: 'repeated key',
      },
    ],
    [
      'contracts of an edge that is not there and no key twice',
      { options: { file: WITH_E2 }, comes: null, reason: 'dropped edges' },
    ],
  ])('%s', async (_what, { options, comes, reason }) => {
    const room = await enterRoom(options);
    const file = comes ?? (options.file as string);

    if (comes !== null) {
      await putTheirs(room, comes);
    }

    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [file], reasons: [reason], title: 'mine' });
  });

  it.each<[string, { options: RoomOptions; comes: string | null; reason: string }]>([
    ['no file at the entry', { options: { file: null }, comes: TWICE, reason: 'repeated key' }],
    [
      'no file at the entry, then the file of another diagram',
      { options: { file: null }, comes: TWICE_OF_OTHER, reason: `of ${SCHEMA_Z.name}` },
    ],
    [
      'the file of a diagram that is gone',
      { options: overRemnant(TWICE_OF_NOBODY), comes: null, reason: 'other file' },
    ],
  ])('the window starts with no contracts: %s', async (_what, { options, comes, reason }) => {
    const room = await enterRoom(options);
    const file = comes ?? (options.file as string);

    if (comes !== null) {
      await putTheirs(room, comes);
    }

    addContract(room);
    await room.save();

    await expectCopies(room, { files: [file], reasons: [reason], title: 'mine' });
  });
});

describe('the file is changed between the read and the write', () => {
  const MENDED = fileOf({ e1: [createCall('lost'), createCall('c1')] });
  const SECOND = entryTwice(fileOf(OWN), JSON.stringify([createCall('second')]));
  const CHANGED = fileOf({ e1: [createCall('c1', 'theirs')] });

  it.each([
    ['mended, the last entry alone', { comes: fileOf(OWN), copies: [], bars: [] }],
    ['mended, both in one list', { comes: MENDED, copies: [MENDED], bars: ['changed'] }],
    ['another key twice', { comes: SECOND, copies: [SECOND], bars: ['repeated key'] }],
  ])('before the edit: %s', async (_what, { comes, copies, bars }) => {
    const room = await enterRoom({ file: TWICE });

    await putTheirs(room, comes);
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: copies, reasons: bars, title: 'mine' });
  });

  it.each([
    ['another key twice', SECOND, 'repeated key'],
    ['a change with no key twice', CHANGED, 'changed'],
  ])('while the copy is made: %s', async (_what, comes, reason) => {
    const room = await enterRoom({ file: TWICE });

    room.calls.before('writeBytes', COPY_PATH, () => putTheirs(room, comes));
    await saveTitle(room, 'mine');

    expect(takeJournal(room)).toBe('mark read list copy mark read list copy write mark');
    expect(await seenOf(room)).toEqual({
      copies: [latin(TWICE), latin(comes)],
      bars: [reason],
      named: [latin(comes)],
    });
    expect(await room.titles()).toEqual({ e1: ['mine'] });
  });
});

describe('an edge is turned round and the view was never open', () => {
  const written = (room: Room) => room.calls.log.filter((call) => call.startsWith('write'));

  it('the copy, the contracts, the sheet; the next edit copies nothing', async () => {
    const room = await createRoom({ file: TWICE });

    await reverse(room);
    await room.save();

    expect(written(room).slice(0, 2)).toEqual([
      `writeBytes ${COPY_PATH}`,
      `writeText ${CONTRACTS_PATH_X}`,
    ]);
    expect(written(room).lastIndexOf(`writeText ${SCHEMA_X.file}`)).toBeGreaterThan(1);
    expect(await sourceOfEdge(room)).toBe('n_2');
    await expectCopies(room, { files: [TWICE], reasons: ['repeated key'], title: 'c1' });
    await room.enter();
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [TWICE], reasons: ['repeated key'], title: 'mine' });
  });

  it('the copy fails: the reversal is refused, both files stay; the next save copies once', async () => {
    const room = await createRoom({ file: TWICE });
    const sheet = await room.disk(SCHEMA_X.file);

    room.calls.failNext('writeBytes', COPY_PATH);
    await reverse(room);
    await room.save();

    expect({
      code: room.error(),
      file: await room.disk(),
      sheet: await room.disk(SCHEMA_X.file),
      seen: await seenOf(room),
    }).toEqual({
      code: 'io',
      file: latin(TWICE),
      sheet,
      seen: { copies: [], bars: [], named: [] },
    });
    await room.save();

    await expectCopies(room, { files: [TWICE], reasons: ['repeated key'], title: 'c1' });
    expect(await sourceOfEdge(room)).toBe('n_2');
  });

  it('the last entry is empty: the sheet is written, the contracts file is left', async () => {
    const file = entryTwice(fileOf({ e1: [] }));
    const room = await createRoom({ file });

    await reverse(room);
    await room.save();

    expect(room.status()).toBe('saved');
    expect(await sourceOfEdge(room)).toBe('n_2');
    expect(await room.disk()).toBe(latin(file));
    expect(await seenOf(room)).toEqual({ copies: [], bars: [], named: [] });
  });
});
