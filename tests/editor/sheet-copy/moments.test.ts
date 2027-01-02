// @vitest-environment node
// Another program changes the sheet in the middle of what the person or the window does.
import { afterEach, describe, expect, it } from 'vitest';
import { guardedWindow } from '@tests/editor/reverse-edge/leave-wait/window-close';
import {
  CONTRACTS_PATH_X,
  COPY_OF_SHEET,
  MANIFEST,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  barNow,
  cleanUp,
  expectNoCopies,
  expectSheetCopies,
  foreign,
  goTo,
  latin,
  listX,
  loseX,
  move,
  openSheetRoom,
  park,
  placeOnDisk,
  putSheet,
  question,
  reverse,
  saveMove,
  sheetCopies,
  sourceOnDisk,
  waitUntil,
} from './support';
import type { SheetRoom } from './support';

afterEach(cleanUp);

async function asked(room: SheetRoom): Promise<void> {
  move(room, 50);
  room.session.select(SCHEMA_Z.id);
  await waitUntil(() => expect(question(room)).not.toBeNull());
}

describe('under the question before the diagram is left', () => {
  it('"Save" copies the version, and the bar stands over the next diagram', async () => {
    const room = await openSheetRoom();

    await asked(room);
    await putSheet(room);
    room.session.answerLeave('save');
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));

    await expectSheetCopies(room, { files: [foreign()] });
    expect(barNow(room)).toMatchObject({ name: 'x' });
    expect(await placeOnDisk(room)).toBe(50);
  });

  it('"Don’t save" leaves the version, and the diagram opened again knows it', async () => {
    const room = await openSheetRoom();

    await asked(room);
    await putSheet(room);
    room.session.answerLeave('discard');
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
    expect(await room.disk(SHEET)).toBe(latin(foreign()));
    await goTo(room, SCHEMA_X.id);
    await saveMove(room, 60);

    await expectNoCopies(room, 60);
  });

  it('"Save" in the question of the window copies the version, and the window closes', async () => {
    const room = await openSheetRoom();
    const { guard, closeWindow } = guardedWindow(room.session, { autosave: false });

    move(room, 50);
    const request = closeWindow();

    await waitUntil(() => expect(guard.getState().open).toBe(true));
    await putSheet(room);
    guard.answer('save');
    await waitUntil(() => expect(request.state).toBe('closed'));

    expect(await sheetCopies(room)).toEqual([latin(foreign())]);
    expect(await placeOnDisk(room)).toBe(50);
  });
});

describe('between the calls of the window', () => {
  it('while the contracts of an edge turned round are read', async () => {
    const room = await openSheetRoom();
    const held = park(room, 'readText', CONTRACTS_PATH_X);
    const reversing = reverse(room);

    await held.reached;
    await putSheet(room);
    held.go();
    await reversing;
    await room.save();

    await expectSheetCopies(room, { files: [foreign()] });
    expect(await sourceOnDisk(room)).toBe('n_2');
  });

  it('between two autosaves that follow at once', async () => {
    const room = await openSheetRoom({ autosave: true });
    const held = park(room, 'writeText', MANIFEST);

    move(room, 50);
    await held.reached;
    // The first write has laid its sheet and waits for its record; the second has to see the change
    move(room, 60);
    await putSheet(room);
    held.go();
    await waitUntil(async () => expect(await placeOnDisk(room)).toBe(60));
    await waitUntil(() => expect(room.status()).toBe('saved'));

    await expectSheetCopies(room, { files: [foreign()], place: 60 });
  });

  it('a write finished after "Don’t save" is no change for the diagram opened again', async () => {
    const room = await openSheetRoom();

    await asked(room);
    const held = park(room, 'writeText', SHEET);
    const saving = room.open().persistence.save();

    await held.reached;
    room.session.answerLeave('discard');
    held.go();
    await saving;
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
    await goTo(room, SCHEMA_X.id);
    await saveMove(room, 60);

    await expectNoCopies(room, 60);
  });
});

describe('the diagram is out of the project, and a changed sheet lies at its old place', () => {
  it.each<[string, (room: SheetRoom) => Promise<void>]>([
    ['the entry alone went', (room) => loseX(room, { hasFiles: true })],
    [
      'both files went and the sheet came back',
      async (room) => {
        await loseX(room, { hasFiles: false });
        await putSheet(room);
      },
    ],
    [
      'both files went and came back with the entry',
      async (room) => {
        await loseX(room, { hasFiles: false });
        await listX(room);
      },
    ],
  ])('%s: "Save" of an edit copies it and brings the diagram back', async (_what, arrange) => {
    const room = await openSheetRoom();

    await arrange(room);
    await putSheet(room);
    await saveMove(room, 50);

    await expectSheetCopies(room, { files: [foreign()], place: 50 });
    expect(await room.world.fileOf(SCHEMA_X.id)).toBe(SHEET);
  });
});

describe('the bar is closed while the next copy is made', () => {
  it.each(['writeBytes', 'writeText'] as const)('right before the %s', async (op) => {
    const room = await openSheetRoom();

    await putSheet(room, foreign('one'));
    await saveMove(room, 50);
    await putSheet(room, foreign('two'));
    room.calls.before(op, op === 'writeBytes' ? 'schemas/x.<time>.bak.json' : SHEET, () =>
      room.session.closeSheetAside(),
    );
    await saveMove(room, 60);

    await expectSheetCopies(room, { files: [foreign('one'), foreign('two')], place: 60 });
    expect(barNow(room)?.path).toBe(room.sheetBars[1]?.path);
  });
});

it('the diagram is deleted while its last write waits: the bar stands with no diagram open', async () => {
  const room = await openSheetRoom();
  const held = park(room, 'writeBytes', COPY_OF_SHEET);

  expect(await room.session.remove(SCHEMA_Z.id)).toMatchObject({ ok: true });
  await putSheet(room);
  move(room, 50);
  const saving = room.save();

  await held.reached;
  const removing = room.session.remove(SCHEMA_X.id);

  held.go();
  await saving;
  expect(await removing).toMatchObject({ ok: true });

  expect(room.session.getSnapshot().session).toBeNull();
  await expectSheetCopies(room, { files: [foreign()] });
  expect(barNow(room)).toMatchObject({ name: 'x' });
  expect(await room.disk(SHEET)).toBeUndefined();
});

it('six autosaves after one version make one copy, the same version put back makes one more', async () => {
  const room = await openSheetRoom({ autosave: true });
  const autosaved = async (place: number) => {
    move(room, place);
    await waitUntil(async () => expect(await placeOnDisk(room)).toBe(place));
    await waitUntil(() => expect(room.status()).toBe('saved'));
  };

  await putSheet(room);

  for (const place of [51, 52, 53, 54, 55, 56]) {
    await autosaved(place);
  }

  await expectSheetCopies(room, { files: [foreign()], place: 56 });
  await putSheet(room);
  await autosaved(57);

  await expectSheetCopies(room, { files: [foreign(), foreign()], place: 57 });
}, 30_000);

it('a version with a conflict of git is copied under the edit and under "Save" of a lost diagram', async () => {
  const conflict = '<<<<<<< HEAD\n{}\n=======\n{"a":1}\n>>>>>>> theirs\n';
  const room = await openSheetRoom();

  await putSheet(room, conflict);
  await saveMove(room, 50);
  await expectSheetCopies(room, { files: [conflict], place: 50 });
  await loseX(room, { hasFiles: false });
  await listX(room);
  await putSheet(room, conflict);
  room.session.saveLost();
  await waitUntil(async () => expect(await placeOnDisk(room)).toBe(50));
  await waitUntil(() => expect(room.status()).toBe('saved'));

  expect(await sheetCopies(room)).toEqual([latin(conflict), latin(conflict)]);
  expect(barNow(room)?.path).toBe(room.sheetBars.at(-1)?.path);
  expect(room.sheetBars).toHaveLength(2);
});
