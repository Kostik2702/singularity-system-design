// @vitest-environment node
// Which calls about the contracts file the window makes, in full and in order, and what a change between them does.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  COPY_PATH,
  NEWER,
  OWN,
  WITH_ORPHAN,
  addContract,
  afterNextMark,
  answerMark,
  cleanUp,
  createCall,
  createRoom,
  enterRoom,
  expectCopies,
  expectQuiet,
  fileOf,
  latin,
  putCopyBack,
  putNow,
  putTheirs,
  saveTitle,
  seenOf,
  takeJournal,
  theirs,
  touch,
} from './support';

afterEach(cleanUp);

describe('nobody else writes', () => {
  it('the entry, the edits, the saves, the sheet and the export', async () => {
    const room = await createRoom({ file: OWN });
    const seen: string[] = [];
    const step = async (act: () => unknown) => {
      await act();
      seen.push(takeJournal(room));
    };

    await step(() => room.enter());
    await step(() => room.title('one'));
    await step(() => room.save());
    await step(() => saveTitle(room, 'two'));
    await step(() => saveTitle(room, 'three'));

    await step(async () => {
      room.dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x: 40, y: 40 }] });
      await room.save();
    });

    await step(() => room.open().contracts.readForExport());

    const write = 'mark write mark';

    expect(seen).toEqual(['mark read', '', write, write, write, '', '']);
    await expectQuiet(room, 'three');
  });

  it('"Start over" of a damaged file asks the mark once, right after the empty file', async () => {
    const room = await createRoom({ file: '{"formatVersion":1,' });

    await room.enter();
    expect(room.phase()).toBe('blocked');
    takeJournal(room);
    await room.open().contracts.startOver();
    expect(takeJournal(room)).toBe('read list copy write mark');
    const bars = room.shown.length;

    addContract(room, 'added');
    await room.save();

    expect(takeJournal(room)).toBe('mark write mark');
    expect(await room.copies()).toEqual(['{"formatVersion":1,']);
    expect(room.shown).toHaveLength(bars);
    expect(await room.titles()).toEqual({ e1: ['added'] });
  });
});

describe('the file changes while the window writes', () => {
  /** Long enough for its text to be made in more than ten slices. */
  const long = Array.from({ length: 6000 }, (_, i) => createCall(`c${i + 2}`, 'x'.repeat(200)));

  it('between two slices of the text: copied', async () => {
    const room = await enterRoom({ file: { e1: [createCall('c1'), ...long] } });
    let isPut = false;

    room.title('mine');
    const saving = room.save();
    const timer = setTimeout(() => {
      isPut = room.onContractsPath().length === 0;
      putNow(room, theirs());
    });

    await saving;
    clearTimeout(timer);

    expect(isPut, 'the change came before the first call').toBe(true);
    expect(await room.copies()).toEqual([latin(theirs())]);
    expect((await room.titles()).e1?.[0]).toBe('mine');
  });

  it('right after the answer about the mark: the write was called before it', async () => {
    const room = await enterRoom({ file: { e1: [createCall('c1'), ...long] } });
    const order: string[] = [];

    afterNextMark(() => {
      setTimeout(() => order.push(room.onContractsPath().at(-1) ?? 'no call'));
    });

    await saveTitle(room, 'mine');

    expect(order).toEqual([`writeText ${CONTRACTS_PATH_X}`]);
    expect(await room.copies()).toEqual([]);
  });

  const FIRST = theirs('first');
  const SECOND = theirs('second');
  const READ = `readBytes ${CONTRACTS_PATH_X}`;
  const COPY = `writeBytes ${COPY_PATH}`;

  it.each([
    [
      'another version during the read',
      {
        lies: FIRST,
        at: READ,
        comes: SECOND,
        copies: [FIRST, SECOND],
        journal: 'mark read list copy mark read list copy write mark',
      },
    ],
    [
      'another version during the copy',
      {
        lies: FIRST,
        at: COPY,
        comes: SECOND,
        copies: [FIRST, SECOND],
        journal: 'mark read list copy mark read list copy write mark',
      },
    ],
    [
      'the same bytes during the copy',
      {
        lies: FIRST,
        at: COPY,
        comes: FIRST,
        copies: [FIRST],
        journal: 'mark read list copy mark read write mark',
      },
    ],
    [
      'another version during the read of a known one',
      {
        lies: null,
        at: READ,
        comes: FIRST,
        copies: [FIRST],
        journal: 'mark read mark read list copy write mark',
      },
    ],
    [
      'the version read at the entry, during the copy',
      {
        lies: FIRST,
        at: COPY,
        comes: fileOf(OWN),
        copies: [FIRST],
        journal: 'mark read list copy mark read write mark',
      },
    ],
  ])('%s', async (_what, { lies, at, comes, copies, journal }) => {
    const room = await enterRoom();
    const [op, file] = at.split(' ') as ['readBytes' | 'writeBytes', string];

    await (lies === null ? touch(room) : putTheirs(room, lies));

    if (op === 'readBytes') {
      // The answer is what lay there, the change comes before the next call
      room.calls.before('readBytes', file, () => {
        const next = lies === null ? 'fileMark' : 'list';

        room.calls.before(next, lies === null ? file : 'schemas', () => putTheirs(room, comes));
      });
    } else {
      room.calls.before('writeBytes', file, () => putTheirs(room, comes));
    }

    await saveTitle(room, 'mine');

    expect(takeJournal(room)).toBe(journal);
    const seen = await seenOf(room);

    expect(seen).toEqual({
      copies: copies.map(latin),
      bars: ['changed'],
      named: [latin(copies.at(-1) ?? '')],
    });
    expect(await room.titles()).toEqual({ e1: ['mine'] });
  });

  it.each([
    ['nothing was changed', null, []],
    ['another program changed it', theirs(), [theirs()]],
  ])(
    'the mark is new at every ask, %s: two reads a write, never a refusal',
    async (_what, file, copies) => {
      const room = await enterRoom();
      let ask = 0;

      if (file !== null) {
        await putTheirs(room, file);
      }

      answerMark(() => `mark ${++ask}`);

      for (const title of ['one', 'two', 'three']) {
        takeJournal(room);
        await saveTitle(room, title);
        expect(takeJournal(room).match(/\bread\b(?!-)/g)).toHaveLength(2);
        expect(room.status()).toBe('saved');
      }

      expect(await room.copies()).toEqual(copies.map(latin));
    },
  );

  it('a newer version came during the copy: refused, the copy is named by the write that passes', async () => {
    const room = await enterRoom();

    await putTheirs(room);
    room.calls.before('writeBytes', COPY_PATH, () => putTheirs(room, NEWER));
    await saveTitle(room, 'mine');

    expect({ code: room.error(), disk: await room.disk() }).toEqual({
      code: 'newer_version',
      disk: NEWER,
    });
    expect(await seenOf(room)).toEqual({ copies: [latin(theirs())], bars: [], named: [] });
    await room.world.remove(CONTRACTS_PATH_X);
    await room.save();

    await expectCopies(room, { files: [theirs()], reasons: ['changed'], title: 'mine' });
  });
});

describe('a file with contracts of an edge that is not there', () => {
  const FILE = fileOf(WITH_ORPHAN);

  it('is copied by the first write alone, and again once it is put back', async () => {
    const room = await enterRoom({ file: WITH_ORPHAN });
    const copy = 'mark read list copy mark write mark';

    await saveTitle(room, 'one');
    expect(takeJournal(room)).toBe(copy);
    await expectCopies(room, { files: [FILE], reasons: ['dropped edges'], title: 'one' });
    await saveTitle(room, 'two');
    expect(takeJournal(room)).toBe('mark write mark');
    await saveTitle(room, 'three');
    expect(takeJournal(room)).toBe('mark write mark');
    await putCopyBack(room);
    takeJournal(room);
    await saveTitle(room, 'four');

    expect(takeJournal(room)).toBe(copy);
    expect(await room.copies()).toEqual([latin(FILE)]);
    expect(room.bars()).toHaveLength(2);
    expect(await room.titles()).toEqual({ e1: ['four'] });
  });

  it('the last read decides: the file lost those contracts between two entries', async () => {
    const room = await enterRoom({ file: WITH_ORPHAN });

    room.leave();
    await putTheirs(room, fileOf(OWN));
    await room.enter();
    takeJournal(room);
    await saveTitle(room, 'mine');

    expect(takeJournal(room)).toBe('mark write mark');
    await expectQuiet(room, 'mine');
  });

  it('the last read decides: a second entry finds them again', async () => {
    const room = await enterRoom({ file: WITH_ORPHAN });

    room.leave();
    await room.enter();
    await saveTitle(room, 'mine');

    await expectCopies(room, { files: [FILE], reasons: ['dropped edges'], title: 'mine' });
  });

  it('"Start over" of the damaged file ends it: one copy, of the damaged file', async () => {
    const room = await enterRoom({ file: WITH_ORPHAN });

    room.leave();
    await putTheirs(room, '{"formatVersion":1,');
    await room.enter();
    await room.open().contracts.startOver();
    addContract(room, 'added');
    await room.save();

    expect(await room.copies()).toEqual(['{"formatVersion":1,']);
    expect(await room.titles()).toEqual({ e1: ['added'] });
  });
});
