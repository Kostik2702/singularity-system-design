// @vitest-environment node
// A sheet that had a key twice when it was opened: when the copy is made and what the bar says of it.
import { afterEach, describe, expect, it } from 'vitest';
import {
  OPENED,
  SCHEMA_X,
  SHEET,
  cleanUp,
  expectNoCopies,
  expectSheetCopies,
  latin,
  move,
  openSheetRoom,
  putSheet,
  saveMove,
  sheetOf,
} from './support';
import type { SheetRoom } from './support';

afterEach(cleanUp);

const NAME = '"name": "Web"';
/** The first node is called twice; the app reads the last name. */
const TWICE = OPENED.replace(NAME, `"name": "Old", ${NAME}`);
const MOVED_TWICE = TWICE.replace('"x": 300', '"x": 333');
/** Mended by hand: only the first entry was left. */
const MENDED_BY_FIRST = OPENED.replace(NAME, '"name": "Old"');

async function openWith(text: string): Promise<SheetRoom> {
  return openSheetRoom({ first: ({ put }) => put(SHEET, text) });
}

async function expectSilentOpening(room: SheetRoom, text: string): Promise<void> {
  expect(room.editor().schema.nodes[0]?.name).toBe('Web');
  expect(await room.disk(SHEET)).toBe(latin(text));
  await expectNoCopies(room);
}

describe('a key that stood twice at the opening', () => {
  it.each([
    ['in a node', TWICE],
    [
      'as the same node twice in the layout',
      OPENED.replace('"n_1": {', '"n_1": { "x": 5, "y": 5 },\n      "n_1": {'),
    ],
    ['as the nodes twice', OPENED.replace('"nodes": [', '"nodes": [],\n  "nodes": [')],
    ['written another way', OPENED.replace(NAME, `"\\u006eame": "Old", ${NAME}`)],
  ])('%s: the first write copies the file, the second does not', async (_where, text) => {
    expect(text).not.toBe(OPENED);
    const room = await openWith(text);

    await expectSilentOpening(room, text);
    await saveMove(room, 50);
    await saveMove(room, 60);

    await expectSheetCopies(room, { files: [text], reasons: ['repeated'], place: 60 });
  });

  it('numbers written in other ways, a key of two nodes and a text with keys are no repeat', async () => {
    const text = OPENED.replace('"x": 300', '"x": 3e2')
      .replace('"x": 600', '"x": 600.0')
      .replace('"Ledger"', '"{\\"a\\":1,\\"a\\":2}"');
    const room = await openWith(text);

    await saveMove(room, 50);

    await expectNoCopies(room, 50);
  });
});

describe('what happens before the first write decides the words', () => {
  it.each<
    [
      string,
      {
        act: (room: SheetRoom) => Promise<unknown>;
        copy: string | null;
        reason: 'changed' | 'repeated';
        name?: string;
      },
    ]
  >([
    [
      'another program changed it and left the repeat',
      { act: (room) => putSheet(room, MOVED_TWICE), copy: MOVED_TWICE, reason: 'repeated' },
    ],
    [
      'the first write was refused after the copy',
      {
        act: (room) => {
          room.calls.failNext('writeText', SHEET);

          return saveMove(room, 40);
        },
        copy: TWICE,
        reason: 'repeated',
      },
    ],
    [
      '"Save" was pressed with nothing edited',
      { act: (room) => room.save(), copy: TWICE, reason: 'repeated' },
    ],
    [
      'another program mended it by the first entry',
      { act: (room) => putSheet(room, MENDED_BY_FIRST), copy: MENDED_BY_FIRST, reason: 'changed' },
    ],
    [
      'another program mended it by the last entry',
      { act: (room) => putSheet(room, OPENED), copy: null, reason: 'changed' },
    ],
    [
      'the diagram was renamed',
      { act: (room) => room.session.rename(SCHEMA_X.id, 'New'), copy: null, reason: 'changed' },
    ],
  ])('%s', async (_what, { act, copy, reason }) => {
    const room = await openWith(TWICE);

    await act(room);
    await expectBarless(room);
    await saveMove(room, 50);
    await saveMove(room, 60);

    await expectSheetCopies(room, {
      files: copy === null ? [] : [copy],
      reasons: copy === null ? [] : [reason],
      place: 60,
    });
  });

  it('renamed, then moved by another program: the words are about the change', async () => {
    const room = await openWith(TWICE);

    await room.session.rename(SCHEMA_X.id, 'New');
    const moved = (await room.world.get(SHEET)).replace('"x": 300', '"x": 333');

    await putSheet(room, moved);
    await saveMove(room, 50);

    await expectSheetCopies(room, { files: [moved], name: 'New', place: 50 });
  });
});

async function expectBarless(room: SheetRoom): Promise<void> {
  await Promise.resolve();
  expect(room.sheetBars).toEqual([]);
}

it('a sheet whose opening drops what it may not hold is written with no copy', async () => {
  const withNote = sheetOf(['e1'], SCHEMA_X.id, { note: 'e_note' });
  const room = await openWith(withNote.replaceAll('\n', '\r\n'));

  expect(room.editor().schema.edges).toHaveLength(1);
  move(room, 50);
  await room.save();

  await expectNoCopies(room, 50);
});
