// @vitest-environment node
// What the window does not write over, what it copies under other words, and how a failed write is repeated.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONFLICT,
  CONTRACTS_PATH_X,
  COPY_PATH,
  NEWER,
  OWN,
  SCHEMA_X,
  SCHEMA_Z,
  WITH_ORPHAN,
  addContract,
  afterNextMark,
  answerMark,
  cleanUp,
  createCall,
  enterRoom,
  expectCopies,
  expectQuiet,
  fileOf,
  landWithError,
  latin,
  overRemnant,
  putNow,
  putTheirs,
  reverse,
  saveTitle,
  seenOf,
  sheetOf,
  sourceOfEdge,
  takeJournal,
  theirs,
} from './support';
import type { Room, RoomOptions } from './support';

afterEach(cleanUp);

const OF_OTHER = fileOf({ z1: [createCall('z')] }, SCHEMA_Z.id);
const OF_NOBODY = fileOf({ e1: [createCall('n')] }, 'sch_nobody');

/** The save is refused: the file is `file` to the byte, there is no copy, the edit stays in the window. */
async function expectRefused(room: Room, code: string, file: string): Promise<void> {
  expect({
    code: room.error(),
    status: room.status(),
    disk: await room.disk(),
    isUnsaved: room.open().persistence.hasUnsavedChanges(),
    seen: await seenOf(room),
  }).toEqual({
    code,
    status: 'error',
    disk: latin(file),
    isUnsaved: true,
    seen: { copies: [], bars: [], named: [] },
  });
}

describe('the check or the copy fails', () => {
  it('the read, then the copy, then nothing: one copy at the end', async () => {
    const room = await enterRoom();

    await putTheirs(room);
    room.calls.failNext('readBytes', CONTRACTS_PATH_X);
    await saveTitle(room, 'mine');
    await expectRefused(room, 'io', theirs());
    room.calls.failNext('writeBytes', COPY_PATH);
    await room.save();
    await expectRefused(room, 'io', theirs());
    await room.save();

    await expectCopies(room, { files: [theirs()], reasons: ['changed'], title: 'mine' });
  });

  it('no mark and no read, though nobody wrote: refused, then written with no copy', async () => {
    const room = await enterRoom();

    answerMark(() => null);
    room.calls.failNext('readBytes', CONTRACTS_PATH_X);
    await saveTitle(room, 'mine');
    await expectRefused(room, 'io', fileOf(OWN));
    await room.save();

    await expectQuiet(room, 'mine');
  });
});

describe('a file that is never written over', () => {
  const written = async () => {
    const room = await enterRoom();

    await saveTitle(room, 'before');

    return room;
  };

  it.each([
    [
      'of a newer version, after the read',
      { prepare: enterRoom, file: NEWER, code: 'newer_version' },
    ],
    ['of a newer version, after a write', { prepare: written, file: NEWER, code: 'newer_version' }],
    [
      'of another diagram, after the read',
      { prepare: enterRoom, file: OF_OTHER, code: 'schema_mismatch' },
    ],
    [
      'of another diagram, after a write',
      { prepare: written, file: OF_OTHER, code: 'schema_mismatch' },
    ],
  ])('%s', async (_what, { prepare, file, code }) => {
    const room = await prepare();

    await putTheirs(room, file);
    await saveTitle(room, 'mine');
    await expectRefused(room, code, file);
    await room.world.remove(CONTRACTS_PATH_X);
    await room.save();

    await expectQuiet(room, 'mine');
  });

  it('of a newer version where there was no file at the entry', async () => {
    const room = await enterRoom({ file: null });

    await putTheirs(room, NEWER);
    addContract(room);
    await room.save();

    await expectRefused(room, 'newer_version', NEWER);
  });
});

describe('the mark is gone after a copy made without parsing', () => {
  it.each([
    ['a newer version', { file: NEWER, code: 'newer_version' }],
    ['another diagram', { file: OF_OTHER, code: 'schema_mismatch' }],
  ])('%s is not written over', async (_what, { file, code }) => {
    const room = await enterRoom({ file: WITH_ORPHAN });

    // The first ask answers as before, the file is replaced before the read, then no mark

    afterNextMark(() => {
      putNow(room, file);
      answerMark(() => null);
    });

    await saveTitle(room, 'mine');

    expect({
      code: room.error(),
      status: room.status(),
      disk: await room.disk(),
      isUnsaved: room.open().persistence.hasUnsavedChanges(),
      seen: await seenOf(room),
    }).toEqual({
      code,
      status: 'error',
      disk: latin(file),
      isUnsaved: true,
      seen: { copies: [latin(file)], bars: [], named: [] },
    });
    await room.world.remove(CONTRACTS_PATH_X);
    await room.save();

    await expectCopies(room, { files: [file], reasons: ['dropped edges'], title: 'mine' });
  });
});

describe('a file that is copied under the words it had', () => {
  const NONE: RoomOptions = { file: null };
  const READ: RoomOptions = { file: OWN };
  const UNPARSED = `{"formatVersion":1,"schemaId":"${SCHEMA_X.id}","edges":7}`;

  it.each([
    [
      'another diagram where there was none',
      { at: NONE, lies: OF_OTHER, reason: `of ${SCHEMA_Z.name}` },
    ],
    ['this diagram where there was none', { at: NONE, lies: theirs(), reason: 'appeared' }],
    ['marks of a git conflict', { at: READ, lies: CONFLICT, reason: 'other file' }],
    ['a diagram that is not in the project', { at: READ, lies: OF_NOBODY, reason: 'other file' }],
    ['nothing in the file', { at: READ, lies: '', reason: 'other file' }],
    ['null in the file', { at: READ, lies: 'null', reason: 'other file' }],
    ['this diagram, not to be parsed', { at: READ, lies: UNPARSED, reason: 'changed' }],
  ])('%s', async (_what, { at, lies, reason }) => {
    const room = await enterRoom(at);

    await putTheirs(room, lies);

    if (at === NONE) {
      addContract(room);
    } else {
      room.title('mine');
    }

    await room.save();

    await expectCopies(room, { files: [lies], reasons: [reason], title: 'mine' });
  });

  it('the remnant that lay there at the entry and was not touched', async () => {
    const room = await enterRoom(overRemnant(OF_NOBODY));

    addContract(room);
    await room.save();

    await expectCopies(room, { files: [OF_NOBODY], reasons: ['other file'], title: 'mine' });
  });

  it('a removed file is made anew with no copy, and the next write asks only the mark', async () => {
    const room = await enterRoom();

    await room.world.remove(CONTRACTS_PATH_X);
    await saveTitle(room, 'one');
    await expectQuiet(room, 'one');
    takeJournal(room);
    await saveTitle(room, 'two');

    expect(takeJournal(room)).toBe('mark write mark');
    await expectQuiet(room, 'two');
  });
});

describe('a refusal makes nothing known', () => {
  const FOREIGN_SHEET = sheetOf(['e1'], 'sch_other');

  it.each<[string, RoomOptions, string]>([
    ['the contracts were read', {}, 'changed'],
    ['there was no file', { file: null }, 'appeared'],
    ['there was a remnant', overRemnant(OF_NOBODY), 'appeared'],
  ])('%s at the entry, another diagram lay in the way and left', async (_what, options, reason) => {
    const room = await enterRoom(options);
    const sheet = await room.world.get(SCHEMA_X.file);
    const isRead = !('file' in options);

    addContract(room, 'mine', 'c9');
    await (isRead ? putTheirs(room, OF_OTHER) : room.world.put(SCHEMA_X.file, FOREIGN_SHEET));
    await room.save();
    expect(room.error()).toBe('schema_mismatch');
    await room.world.put(SCHEMA_X.file, sheet);
    await putTheirs(room);
    await room.save();

    expect(await seenOf(room)).toEqual({
      copies: [latin(theirs())],
      bars: [reason],
      named: [latin(theirs())],
    });
    expect((await room.titles()).e1).toContain('mine');
  });
});

describe('the write failed after the copy', () => {
  it.each([
    ['nothing changed meanwhile', null, [theirs()]],
    ['another version came meanwhile', theirs('later'), [theirs(), theirs('later')]],
  ])('%s', async (_what, later, copies) => {
    const room = await enterRoom();

    await putTheirs(room);
    room.calls.failNext('writeText', CONTRACTS_PATH_X);
    await saveTitle(room, 'mine');
    expect(await seenOf(room)).toEqual({ copies: [latin(theirs())], bars: [], named: [] });

    if (later !== null) {
      await putTheirs(room, later);
    }

    await room.save();

    expect(await seenOf(room)).toEqual({
      copies: copies.map(latin),
      bars: ['changed'],
      named: [latin(copies.at(-1) ?? '')],
    });
    expect(await room.titles()).toEqual({ e1: ['mine'] });
  });

  it.each([
    ['the read of the file', 'readBytes', CONTRACTS_PATH_X],
    ['the write of the copy', 'writeBytes', COPY_PATH],
    ['the write of the file', 'writeText', CONTRACTS_PATH_X],
    ['the mark in project.json', 'writeText', 'project.json'],
  ] as const)('contracts of an edge that is not there, %s failed', async (_what, op, file) => {
    const room = await enterRoom({ file: WITH_ORPHAN });

    room.calls.failNext(op, file);
    await saveTitle(room, 'mine');
    expect(room.status()).toBe('error');
    await room.save();

    await expectCopies(room, {
      files: [fileOf(WITH_ORPHAN)],
      reasons: ['dropped edges'],
      title: 'mine',
    });
  });

  it('only the mark in project.json failed: the bar stands at once and does not come again', async () => {
    const room = await enterRoom();
    const once = { copies: [latin(theirs())], bars: ['changed'], named: [latin(theirs())] };

    await putTheirs(room);
    room.calls.failNext('writeText', 'project.json');
    await saveTitle(room, 'mine');
    expect(room.status()).toBe('error');
    expect(await seenOf(room)).toEqual(once);
    await room.save();

    expect(room.status()).toBe('saved');
    expect(await seenOf(room)).toEqual(once);
  });
});

describe('the window takes its own write for its own', () => {
  it.each<[string, (room: Room) => unknown]>([
    ['the write did not land', (room) => room.calls.failNext('writeText', CONTRACTS_PATH_X)],
    ['the write landed and answered with an error', landWithError],
    ['project.json was not written', (room) => room.calls.failNext('writeText', 'project.json')],
  ])('%s, edited again and saved', async (_what, fail) => {
    const room = await enterRoom();

    fail(room);
    await saveTitle(room, 'one');
    expect(room.status()).toBe('error');
    await saveTitle(room, 'two');

    await expectQuiet(room, 'two');
  });

  it('two writes landed with an error one after another', async () => {
    const room = await enterRoom();

    for (const title of ['one', 'two']) {
      landWithError(room);
      await saveTitle(room, title);
      expect(room.status()).toBe('error');
    }

    await saveTitle(room, 'three');

    await expectQuiet(room, 'three');
  });

  it('a write landed with an error, the next one did not land', async () => {
    const room = await enterRoom();

    landWithError(room);
    await saveTitle(room, 'one');
    room.calls.failNext('writeText', CONTRACTS_PATH_X);
    await saveTitle(room, 'two');
    expect(room.status()).toBe('error');
    await saveTitle(room, 'three');

    await expectQuiet(room, 'three');
  });

  it('a second edit came while the first was written', async () => {
    const room = await enterRoom();

    room.calls.before('writeText', CONTRACTS_PATH_X, () => {
      room.title('two');
      void room.open().persistence.save();
    });

    await saveTitle(room, 'one');
    await room.save();

    await expectQuiet(room, 'two');
  });

  it.each([['before the save'], ['between the file and project.json']])(
    'both files were renamed outside %s',
    async (when) => {
      const room = await enterRoom();
      const rename = async () => {
        await room.world.move(SCHEMA_X.file, 'schemas/moved.json');
        await room.world.move(CONTRACTS_PATH_X, 'schemas/moved.contracts.json');
        await room.world.edit((all) =>
          all.map((entry) =>
            entry.id === SCHEMA_X.id ? { ...entry, file: 'schemas/moved.json' } : entry,
          ),
        );
      };

      if (when === 'before the save') {
        await rename();
      } else {
        room.calls.before('writeText', CONTRACTS_PATH_X, () =>
          room.calls.before('readText', 'project.json', rename),
        );
      }

      await saveTitle(room, 'mine');
      await room.save();

      expect(room.status()).toBe('saved');
      expect(await seenOf(room)).toEqual({ copies: [], bars: [], named: [] });
      expect(await room.titles('schemas/moved.contracts.json')).toEqual({ e1: ['mine'] });
    },
  );

  it('the edge was turned round and back', async () => {
    const room = await enterRoom();

    await reverse(room);
    await room.save();
    expect(await sourceOfEdge(room)).toBe('n_2');
    room.editor().undo();
    await room.save();

    expect(await sourceOfEdge(room)).toBe('n_1');
    await expectQuiet(room, 'c1');
  });
});
