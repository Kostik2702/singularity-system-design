// @vitest-environment node
// The sheet was not read, its copy was not made or it was not written: what the person is left with.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Op } from '@tests/storage/stale-project/support';
import { guardedWindow } from '@tests/editor/reverse-edge/leave-wait/window-close';
import {
  COPY_OF_SHEET,
  CONTRACTS_PATH_X,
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
  move,
  openSheetRoom,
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

const MINUTE_MS = 60_000;

/** The three files of the reversal by the calls that change or look at them, in order. */
function journalOf(room: SheetRoom): string[] {
  const calls = [`writeText ${CONTRACTS_PATH_X}`, `readBytes ${SHEET}`, `writeText ${SHEET}`];

  return room.calls.log.filter((call) => calls.includes(call));
}

describe('an edge turned round over a changed sheet whose copy is refused', () => {
  async function halfWritten(): Promise<SheetRoom> {
    const room = await openSheetRoom();

    await putSheet(room);
    await reverse(room);
    room.calls.failNext('writeBytes', COPY_OF_SHEET);
    room.calls.log = [];
    await room.save();

    return room;
  }

  it('the contracts go first, the sheet stays as it lay, and nothing is given up', async () => {
    const room = await halfWritten();
    const journal = journalOf(room);

    expect(journal.at(0)).toBe(`readBytes ${SHEET}`);
    expect(journal.slice(1)).toEqual([`writeText ${CONTRACTS_PATH_X}`, `readBytes ${SHEET}`]);
    expect(await room.disk(SHEET)).toBe(latin(foreign()));
    await expectNoCopies(room);
    expect({ status: room.status(), code: room.error() }).toEqual({ status: 'error', code: 'io' });
    expect(room.editor().schema.edges[0]?.from.node).toBe('n_2');
  });

  it('neither question offers "Don’t save"', async () => {
    const room = await halfWritten();
    const { guard, closeWindow } = guardedWindow(room.session, { autosave: false });

    room.session.select(SCHEMA_Z.id);
    await waitUntil(() => expect(question(room)).not.toBeNull());
    expect(question(room)).toMatchObject({ hasHalfSavedLink: true });
    room.session.answerLeave('cancel');
    await waitUntil(() => expect(question(room)).toBeNull());
    closeWindow();
    await waitUntil(() => expect(guard.getState().open).toBe(true));

    expect(guard.getState()).toMatchObject({ hasHalfSavedLink: true });
  });

  it('the next save makes one copy and writes the sheet, and the way out asks nothing', async () => {
    const room = await halfWritten();

    await room.save();

    await expectSheetCopies(room, { files: [foreign()] });
    expect({ status: room.status(), from: await sourceOnDisk(room) }).toEqual({
      status: 'saved',
      from: 'n_2',
    });
    await goTo(room, SCHEMA_Z.id);
    expect(question(room)).toBeNull();
  });
});

const REFUSALS: [string, { op: Op; file: string; copies: string[] }][] = [
  ['the sheet is not read', { op: 'readBytes', file: SHEET, copies: [] }],
  ['the copy is not written', { op: 'writeBytes', file: COPY_OF_SHEET, copies: [] }],
  [
    'the copy is made, the sheet is not written',
    { op: 'writeText', file: SHEET, copies: [foreign()] },
  ],
];

describe.each(REFUSALS)('%s, and the edit is undone', (_what, { op, file, copies }) => {
  async function undone(): Promise<SheetRoom> {
    const room = await openSheetRoom();

    await putSheet(room);
    room.calls.failNext(op, file);
    await saveMove(room, 50);
    expect({ status: room.status(), isDirty: room.editor().hasUnsavedSchema }).toEqual({
      status: 'error',
      isDirty: true,
    });
    room.editor().undo();

    return room;
  }

  it('the window says "saved", no bar stands, and a minute of autosave asks nothing', async () => {
    const room = await undone();

    room.calls.log = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'Date'] });
    room.autosave(true);
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    vi.useRealTimers();

    expect({
      status: room.status(),
      bar: barNow(room),
      notice: room.notice(),
      calls: room.calls.log,
    }).toEqual({ status: 'saved', bar: null, notice: null, calls: [] });
    expect(await room.disk(SHEET)).toBe(latin(foreign()));
    expect(await sheetCopies(room)).toEqual(copies.map(latin));
  });

  it('the ways out ask nothing and touch nothing', async () => {
    const room = await undone();
    const { closeWindow, windowAsked } = guardedWindow(room.session, { autosave: false });
    const request = closeWindow();

    await waitUntil(() => expect(request.state).toBe('closed'));
    await goTo(room, SCHEMA_Z.id);

    expect({ windowAsked, question: question(room) }).toEqual({ windowAsked: [], question: null });
    expect(await room.disk(SHEET)).toBe(latin(foreign()));
    await goTo(room, SCHEMA_X.id);
    await saveMove(room, 50);
    expect(await sheetCopies(room)).toEqual(copies.map(latin));
  });

  it('the next edit that is written makes the only copy or names the one made', async () => {
    const room = await undone();

    await saveMove(room, 70);

    await expectSheetCopies(room, { files: [foreign()], place: 70 });
    move(room, 80);
    await room.save();
    await expectSheetCopies(room, { files: [foreign()], place: 80 });
  });
});
