// @vitest-environment node
// A rename neither hides a version of another program nor makes one; a sheet left as it lay is not known.
import { afterEach, describe, expect, it } from 'vitest';
import {
  MANIFEST,
  OPENED,
  SCHEMA_X,
  SHEET,
  cleanUp,
  expectNoCopies,
  expectSheetCopies,
  foreign,
  latin,
  listX,
  loseX,
  move,
  nameInList,
  openSheetRoom,
  putSheet,
  saveMove,
  sheetCopies,
  sheetOnDisk,
} from './support';
import type { SheetRoom } from './support';

afterEach(cleanUp);

const NEW_NAME = 'Склад';

async function rename(room: SheetRoom): Promise<void> {
  expect(await room.session.rename(SCHEMA_X.id, NEW_NAME)).toEqual({ ok: true });
}

async function expectNamed(room: SheetRoom, name: string): Promise<void> {
  expect({ file: (await sheetOnDisk(room)).name, list: await nameInList(room) }).toEqual({
    file: name,
    list: name,
  });
}

describe('the open diagram is renamed', () => {
  it.each<[string, string]>([
    ['nothing else was done to its file', OPENED],
    [
      'another program had changed the name alone',
      OPENED.replace('"name": "x"', '"name": "Other"'),
    ],
  ])('%s: the next write copies nothing', async (_what, lying) => {
    const room = await openSheetRoom();

    await putSheet(room, lying);
    await rename(room);
    await saveMove(room, 50);

    await expectNoCopies(room, 50);
    await expectNamed(room, NEW_NAME);
  });

  it('after another program changed the sheet: what that one wrote is in the copy', async () => {
    const room = await openSheetRoom();

    await putSheet(room);
    await rename(room);
    await saveMove(room, 50);
    const [copy = '{}', ...others] = await sheetCopies(room);
    const { name, nodes, layout, ...rest } = JSON.parse(
      Buffer.from(copy, 'latin1')
        .toString('utf8')
        .replace(/^\uFEFF/, ''),
    ) as { name: string; nodes: { id: string }[]; layout: { nodes: Record<string, object> } };

    expect(others).toEqual([]);
    expect({ name, nodes: nodes.map(({ id }) => id), moved: layout.nodes.n_2, rest }).toMatchObject(
      {
        name: NEW_NAME,
        nodes: ['n_1', 'n_2', 'n_3', 'n_theirs'],
        moved: { x: 444, y: 40 },
        rest: { 'x-team': 'theirs' },
      },
    );
    expect(room.sheetBars).toMatchObject([{ name: NEW_NAME }]);
    await expectNamed(room, NEW_NAME);
  });

  it('before another program changed the sheet: the copy is that very file', async () => {
    const room = await openSheetRoom();

    await rename(room);
    await putSheet(room);
    await saveMove(room, 50);

    await expectSheetCopies(room, { files: [foreign()], name: NEW_NAME, place: 50 });
    await expectNamed(room, NEW_NAME);
  });

  it('a refused rename puts the file back, and it is copied as it was', async () => {
    const room = await openSheetRoom();

    await putSheet(room);
    room.calls.failNext('writeText', MANIFEST);
    expect(await room.session.rename(SCHEMA_X.id, NEW_NAME)).toMatchObject({ ok: false });
    await saveMove(room, 50);

    await expectSheetCopies(room, { files: [foreign()], place: 50 });
    await expectNamed(room, 'x');
  });

  it('while its write waits in the queue: the sheet and the bar have the new name', async () => {
    const room = await openSheetRoom();

    await putSheet(room);
    move(room, 50);
    const renaming = rename(room);
    const saving = room.save();

    await Promise.all([renaming, saving]);

    expect(room.sheetBars).toMatchObject([{ name: NEW_NAME }]);
    expect(await sheetCopies(room)).toHaveLength(1);
    await expectNamed(room, NEW_NAME);
  });
});

describe('"Save" with nothing edited leaves the version that lies there', () => {
  it.each<[string, (room: SheetRoom) => Promise<void>]>([
    [
      'the diagram was lost, its entry and another sheet came back',
      async (room) => {
        await loseX(room, { hasFiles: false });
        await listX(room);
        await putSheet(room);
      },
    ],
    [
      'the diagram was lost, only another sheet came back',
      async (room) => {
        await loseX(room, { hasFiles: false });
        await putSheet(room);
      },
    ],
    ['the diagram was never lost', (room) => putSheet(room)],
    [
      'an edit was undone before any write',
      async (room) => {
        await putSheet(room);
        move(room, 30);
        room.editor().undo();
      },
    ],
  ])('%s: the first edit copies it', async (_what, arrange) => {
    const room = await openSheetRoom();

    await arrange(room);
    await room.save();
    expect(await room.disk(SHEET)).toBe(latin(foreign()));
    await expectNoCopies(room);
    await saveMove(room, 50);

    await expectSheetCopies(room, { files: [foreign()], place: 50 });
  });
});
