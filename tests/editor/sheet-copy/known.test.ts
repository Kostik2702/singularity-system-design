// @vitest-environment node
// What a session takes for its own sheet: only what it has read at its opening or written, as it is at the write.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { lacksContracts } from '@/features/editor/screen/saved-apart-host/lacks-contracts';
import { runExport } from '@/features/export/export-files';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import {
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
  move,
  openAgain,
  openSheetRoom,
  park,
  putSheet,
  saveMove,
  sheetOnDisk,
} from './support';
import type { SheetRoom } from './support';

afterEach(cleanUp);

/** The storage of the window: its calls go to the log of the room. */
function storageOf(room: SheetRoom) {
  return room.calls.wrap(new NodeFsAdapter(), room.dir);
}

/** Asked from the other diagram, so the sheet of X is read from the disk. */
function exportAll(room: SheetRoom): Promise<unknown> {
  return runExport({
    storage: storageOf(room),
    project: room.session.getSnapshot().project,
    schema: { ...room.editor().schema, id: SCHEMA_Z.id },
    scope: 'project',
    format: 'svg',
    folder: `${room.dir}/export`,
    renderer: {
      svg: () => Promise.resolve('<svg/>'),
      png: () => Promise.resolve(new Uint8Array()),
    },
  } as unknown as Parameters<typeof runExport>[0]);
}

describe('another program changed the sheet, and a read that opens nothing came after', () => {
  it.each<[string, (room: SheetRoom) => Promise<unknown>]>([
    ['the export of the whole project', exportAll],
    [
      'the window about a diagram saved apart',
      (room) => lacksContracts(storageOf(room), room.session.getSnapshot().project, SCHEMA_X.id),
    ],
    [
      'the opening of another diagram that was refused',
      async (room) => {
        room.calls.failNext('readText', SCHEMA_Z.file);
        room.session.select(SCHEMA_Z.id);
        await vi.waitFor(() => expect(room.notice()).toMatchObject({ kind: 'load' }));
        expect(room.open().schemaId).toBe(SCHEMA_X.id);
      },
    ],
  ])('%s: the version is copied', async (_what, read) => {
    const room = await openSheetRoom();

    await putSheet(room);
    await read(room);
    await saveMove(room, 50);

    await expectSheetCopies(room, { files: [foreign()], place: 50 });
  });
});

describe('the knowledge is that of the write, not of the press', () => {
  it('the sheet is changed after "Save" was pressed, while the write waits for its turn', async () => {
    const room = await openSheetRoom();
    const held = park(room, 'writeText', MANIFEST);
    const renaming = room.session.rename(SCHEMA_Z.id, 'Z two');

    await held.reached;
    move(room, 50);
    const saving = room.save();

    await putSheet(room);
    held.go();
    await renaming;
    await saving;

    await expectSheetCopies(room, { files: [foreign()], place: 50 });
  });

  it('two writes in a row with a new edit in the second take each other for their own', async () => {
    const room = await openSheetRoom();
    const held = park(room, 'writeText', SHEET);

    move(room, 50);
    const first = room.save();

    await held.reached;
    move(room, 60);
    const second = room.save();

    held.go();
    await Promise.all([first, second]);

    await expectNoCopies(room, 60);
  });
});

describe('every session knows its own sheet', () => {
  it('both diagrams are written in turn: nothing is copied', async () => {
    const room = await openSheetRoom();

    await saveMove(room, 50);
    await goTo(room, SCHEMA_Z.id);
    await saveMove(room, 20);
    await goTo(room, SCHEMA_X.id);
    await saveMove(room, 60);

    await expectNoCopies(room, 60);
    expect(await room.copyNames()).toEqual([]);
  });

  it('a diagram just created is its own to the first save and to the second', async () => {
    const room = await openSheetRoom();

    expect(await room.session.create('New')).toMatchObject({ ok: true });
    const created = room.open().schemaId;

    for (const id of ['n_first', 'n_second']) {
      room.dispatch({
        type: 'addNode',
        args: { id, type: 'cache', name: id, position: { x: 0, y: 0 } },
      });
      await room.save();
    }

    const file = (await room.world.entries()).find((entry) => entry.id === created)?.file;
    const nodes = (await sheetOnDisk(room, file)).nodes.map(({ id }) => id);

    expect(nodes).toEqual(['n_first', 'n_second']);
    expect({ copies: await room.copyNames(), bar: barNow(room) }).toEqual({
      copies: [],
      bar: null,
    });
  });

  it('a version the diagram was opened anew with is its own', async () => {
    const room = await openSheetRoom();

    await putSheet(room);
    await goTo(room, SCHEMA_Z.id);
    await goTo(room, SCHEMA_X.id);
    await saveMove(room, 50);

    await expectNoCopies(room, 50);
  });

  it('the project opened anew knows the version that lies there', async () => {
    const room = await openSheetRoom();

    await putSheet(room);
    await openAgain(room);
    await saveMove(room, 50);

    await expectNoCopies(room, 50);
  });

  it('two windows over one folder copy what the other one wrote', async () => {
    const room = await openSheetRoom();
    const { project } = await room.world.open();
    const second = createProjectSession({
      storage: new NodeFsAdapter(),
      initial: project,
      isAutosaveOn: () => false,
      onLeave: () => {},
    });

    second.start();
    await vi.waitFor(() => expect(second.getSnapshot().session).not.toBeNull());
    await saveMove(room, 50);
    const ofFirst = await room.world.get(SHEET);

    const other = second.getSnapshot().session;

    other?.store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x: 70, y: 7 }] });
    await other?.persistence.save();
    const ofSecond = await room.world.get(SHEET);

    expect(second.getSnapshot().sheetAside).toMatchObject({ kind: 'sheetAside', name: 'x' });
    await saveMove(room, 60);

    await expectSheetCopies(room, {
      files: [ofFirst, ofSecond],
      reasons: ['changed'],
      place: 60,
    });
  });
});
