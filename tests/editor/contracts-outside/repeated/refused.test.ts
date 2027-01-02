// @vitest-environment node
// A key written twice, and the save does not go through: the copy fails, the write fails, there is nothing to write, or
// the file is one the application never writes over.
import type { TFunction } from 'i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { i18n, initI18n } from '@/i18n';
import { saveErrorText } from '@/features/editor/screen/errors';
import {
  CONTRACTS_PATH_X,
  COPY_PATH,
  NEWER,
  OWN,
  SCHEMA_X,
  SCHEMA_Z,
  cleanUp,
  createCall,
  enterRoom,
  expectCopies,
  fileOf,
  landWithError,
  latin,
  putTheirs,
  saveTitle,
  seenOf,
  takeJournal,
} from '@tests/editor/contracts-outside/support';
import type { Room } from '@tests/editor/contracts-outside/support';
import { TWICE, entryTwice, swap } from './files';

beforeAll(() => initI18n('en'));
afterEach(cleanUp);

const NOTHING = { copies: [], bars: [], named: [] };
const COPIED = { files: [TWICE], reasons: ['repeated key'] };

describe('the copy is not made', () => {
  it.each([
    ['before the entry, the copy fails', { file: TWICE, op: 'writeBytes', place: COPY_PATH }],
    [
      'before the entry, the list of the folder fails',
      { file: TWICE, op: 'list', place: 'schemas' },
    ],
    ['before the entry, the read fails', { file: TWICE, op: 'readBytes', place: CONTRACTS_PATH_X }],
    ['later, the copy fails', { file: fileOf(OWN), op: 'writeBytes', place: COPY_PATH }],
  ] as const)(
    '%s: nothing is written, the next save copies',
    async (_what, { file, op, place }) => {
      const room = await enterRoom({ file });

      await putTheirs(room, TWICE);
      room.calls.failNext(op, place);
      await saveTitle(room, 'one');

      expect({ status: room.status(), code: room.error(), disk: await room.disk() }).toEqual({
        status: 'error',
        code: 'io',
        disk: latin(TWICE),
      });
      expect(takeJournal(room)).not.toMatch(/\bwrite\b/);
      expect(await seenOf(room)).toEqual(NOTHING);
      await room.save();
      await expectCopies(room, { ...COPIED, title: 'one' });
      await saveTitle(room, 'two');

      await expectCopies(room, { ...COPIED, title: 'two' });
    },
  );
});

describe('the copy is made, the write is not', () => {
  it.each<[string, { refuse: (room: Room) => void; after: string[]; disk: string }]>([
    [
      'the write fails',
      {
        refuse: (room) => room.calls.failNext('writeText', CONTRACTS_PATH_X),
        after: [],
        disk: 'c1',
      },
    ],
    ['the write lands with an error', { refuse: landWithError, after: [], disk: 'one' }],
    [
      'the mark in project.json fails',
      {
        refuse: (room) => room.calls.failNext('writeText', 'project.json'),
        after: ['repeated key'],
        disk: 'one',
      },
    ],
  ])('%s: one copy, one bar, and its reason stays', async (_what, { refuse, after, disk }) => {
    const room = await enterRoom({ file: TWICE });

    refuse(room);
    await saveTitle(room, 'one');

    expect(room.status()).toBe('error');
    expect(await room.titles()).toEqual({ e1: [disk] });
    const first = await seenOf(room);

    expect({ copies: first.copies, bars: first.bars }).toEqual({
      copies: [latin(TWICE)],
      bars: after,
    });
    await saveTitle(room, 'two');
    await expectCopies(room, { ...COPIED, title: 'two' });
    await saveTitle(room, 'three');

    await expectCopies(room, { ...COPIED, title: 'three' });
  });
});

describe('the window has nothing to write', () => {
  it('the diagram gets its line in project.json back: the file is left, then copied by the first edit', async () => {
    const room = await enterRoom({ file: TWICE });
    const sheet = await room.world.get(SCHEMA_X.file);

    await room.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
    await room.world.remove(SCHEMA_X.file);
    expect(await room.session.rename(SCHEMA_Z.id, 'Z two')).toEqual({ ok: true });
    await room.world.put(SCHEMA_X.file, sheet);
    await room.save();
    await room.save();

    expect({ status: room.status(), disk: await room.disk() }).toEqual({
      status: 'saved',
      disk: latin(TWICE),
    });
    expect(await seenOf(room)).toEqual(NOTHING);
    await saveTitle(room, 'mine');

    await expectCopies(room, { ...COPIED, title: 'mine' });
  });

  it('a refused edit is undone, then a key twice: the file is left, then copied by the first edit', async () => {
    const room = await enterRoom();

    await putTheirs(room, fileOf({ z1: [createCall('z')] }, SCHEMA_Z.id));
    await saveTitle(room, 'one');
    expect(room.error()).toBe('schema_mismatch');
    room.editor().undo();
    await putTheirs(room, TWICE);
    await room.save();
    await room.save();

    expect({ status: room.status(), disk: await room.disk() }).toEqual({
      status: 'saved',
      disk: latin(TWICE),
    });
    expect(await seenOf(room)).toEqual(NOTHING);
    await saveTitle(room, 'two');

    await expectCopies(room, { ...COPIED, title: 'two' });
  });
});

/** What the person is told and what is left, with the folder and the time of the copy taken out. */
async function outcomeOf(file: string) {
  const room = await enterRoom();

  await putTheirs(room, file);
  await saveTitle(room, 'mine');
  const { lastError } = room.open().persistence;
  const { copies, bars } = await seenOf(room);

  return {
    words: lastError && saveErrorText(i18n.t as TFunction, lastError).replaceAll(room.dir, ''),
    isLeft: (await room.disk()) === latin(file),
    isCopied: copies.length === 1 && copies[0] === latin(file),
    copies: copies.length,
    bars,
  };
}

describe('a file the application refuses or cannot read', () => {
  const ofOther = (edges: string) =>
    `{"formatVersion":1,"schemaId":"${SCHEMA_Z.id}","edges":${edges}}`;
  const merge = (inside: string) => `<<<<<<< HEAD\n${inside}\n=======\n{}\n>>>>>>> theirs\n`;
  const own = (edges: string) => `{"formatVersion":1,"schemaId":"${SCHEMA_X.id}","edges":${edges}}`;
  const REFUSED = { isLeft: true, isCopied: false, copies: 0, bars: [] };
  const COPY = { words: null, isLeft: false, isCopied: true, copies: 1 };

  it.each([
    ['a newer version', { file: swap(NEWER, '"edges"', '"edges":{"a":1},"edges"'), twin: NEWER }],
    [
      'version 1, then 2',
      { file: swap(NEWER, '"formatVersion"', '"formatVersion":1,"formatVersion"'), twin: NEWER },
    ],
    [
      'the file of another diagram',
      { file: ofOther('{"z1":[1],"z1":[]}'), twin: ofOther('{"z1":[]}') },
    ],
    [
      'its own diagram, then another one',
      {
        file: swap(ofOther('{}'), '"schemaId"', `"schemaId":"${SCHEMA_X.id}","schemaId"`),
        twin: ofOther('{}'),
      },
    ],
  ])('%s: refused in the words of a file with no key twice', async (_what, { file, twin }) => {
    const outcome = await outcomeOf(file);

    expect(outcome).toMatchObject(REFUSED);
    expect(outcome.words).toMatch(/\/schemas\/x\.contracts\.json/);
    expect(outcome).toEqual(await outcomeOf(twin));
  });

  it.each([
    [
      'the marks of a merge',
      { file: merge(TWICE), twin: merge(fileOf(OWN)), bars: ['other file'] },
    ],
    [
      'the last edges are a list',
      { file: own('{"e1":[]},"edges":[]'), twin: own('[]'), bars: ['changed'] },
    ],
    [
      'the key __proto__ twice',
      {
        file: own('{"__proto__":[1],"__proto__":[]}'),
        twin: own('{"__proto__":[]}'),
        bars: ['changed'],
      },
    ],
  ])(
    '%s: copied for the reason of a file with no key twice',
    async (_what, { file, twin, bars }) => {
      const outcome = await outcomeOf(file);

      expect(outcome).toEqual({ ...COPY, bars });
      expect(outcome).toEqual(await outcomeOf(twin));
    },
  );

  it('a key twice under the marks of a merge that starts with the file of this diagram', async () => {
    const file = `${entryTwice()}>>>>>>> theirs\n`;

    expect(await outcomeOf(file)).toEqual(await outcomeOf(`${fileOf(OWN)}>>>>>>> theirs\n`));
  });
});
