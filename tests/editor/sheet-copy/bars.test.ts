// @vitest-environment node
// The bar of the sheet beside the one of the contracts, on the ways out, and the copy in the list of diagrams.
import { afterEach, describe, expect, it } from 'vitest';
import { guardedWindow } from '@tests/editor/reverse-edge/leave-wait/window-close';
import {
  CONTRACTS_PATH_X,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  barNow,
  cleanUp,
  createCall,
  expectSheetCopies,
  fileOf,
  foreign,
  goTo,
  latin,
  move,
  openAgain,
  openSheetRoom,
  park,
  placeOnDisk,
  putSheet,
  reverse,
  saveMove,
  sheetCopies,
  sheetCopyNames,
  sourceOnDisk,
  waitUntil,
} from './support';
import type { SheetRoom } from './support';

afterEach(cleanUp);

const THEIR_CONTRACTS = fileOf({ e1: [createCall('c1', 'theirs')] });

/** Another program changed both files of X, and one save of the window went over both. */
async function bothWritten(edit: (room: SheetRoom) => Promise<void> | void): Promise<SheetRoom> {
  const room = await openSheetRoom();

  await room.enter();
  await putSheet(room);
  await room.world.put(CONTRACTS_PATH_X, THEIR_CONTRACTS);
  await edit(room);
  await room.save();
  expect(room.status()).toBe('saved');

  return room;
}

function addContract(room: SheetRoom): void {
  room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('c2') });
}

/** The two bars that stand, by the files of the copies they name. */
async function standing(room: SheetRoom) {
  const files = await room.world.snap();
  const textAt = (path: string | undefined) =>
    Object.entries(files).find(([name]) => room.world.path(name) === path)?.[1] ?? null;

  return { sheet: textAt(barNow(room)?.path), contracts: textAt(room.notice()?.path) };
}

describe('the sheet and the contracts were changed together', () => {
  it.each<[string, (room: SheetRoom) => Promise<void> | void]>([
    ['a contract is added', addContract],
    ['the edge is turned round', reverse],
  ])('%s: two copies and two bars, each with its own path', async (_what, edit) => {
    const room = await bothWritten(edit);

    expect(await room.copyNames()).toHaveLength(2);
    expect(await standing(room)).toEqual({
      sheet: latin(foreign()),
      contracts: latin(THEIR_CONTRACTS),
    });
  });

  it('closing one bar leaves the other, in both orders', async () => {
    const [first, second] = [await bothWritten(addContract), await bothWritten(addContract)];

    first.session.closeSheetAside();
    second.session.report(null);

    expect(await standing(first)).toEqual({ sheet: null, contracts: latin(THEIR_CONTRACTS) });
    expect(await standing(second)).toEqual({ sheet: latin(foreign()), contracts: null });
    first.session.report(null);
    second.session.closeSheetAside();
    expect(await standing(first)).toEqual({ sheet: null, contracts: null });
    expect(await standing(second)).toEqual({ sheet: null, contracts: null });
  });
});

describe('the bar stands until it is closed or the next action with diagrams', () => {
  async function shown(): Promise<SheetRoom> {
    const room = await openSheetRoom();

    await putSheet(room);
    await saveMove(room, 50);
    expect(barNow(room)).not.toBeNull();

    return room;
  }

  it('edits and saves leave it, and closed it does not come back', async () => {
    const room = await shown();

    await saveMove(room, 60);
    expect(barNow(room)).not.toBeNull();
    room.session.closeSheetAside();
    await saveMove(room, 70);

    expect(barNow(room)).toBeNull();
    await expectSheetCopies(room, { files: [foreign()], place: 70 });
  });

  it.each<[string, (room: SheetRoom) => Promise<unknown>]>([
    ['another diagram is opened', (room) => goTo(room, SCHEMA_Z.id)],
    ['a diagram is created', (room) => room.session.create('New')],
    ['this diagram is renamed', (room) => room.session.rename(SCHEMA_X.id, 'New')],
    ['another diagram is deleted', (room) => room.session.remove(SCHEMA_Z.id)],
  ])('%s: it goes', async (_what, act) => {
    const room = await shown();

    await act(room);

    expect(barNow(room)).toBeNull();
    expect(room.sheetBars).toHaveLength(1);
  });
});

describe('the last edit is written on the way out', () => {
  async function editedOver(): Promise<SheetRoom> {
    const room = await openSheetRoom({ autosave: true });

    await putSheet(room);
    move(room, 50);

    return room;
  }

  it('to another diagram: the bar stands over it and names the one left', async () => {
    const room = await editedOver();
    const other = await room.disk(SCHEMA_Z.file);

    await goTo(room, SCHEMA_Z.id);

    expect(barNow(room)).toMatchObject({ name: 'x' });
    await expectSheetCopies(room, { files: [foreign()] });
    expect(await placeOnDisk(room)).toBe(50);
    expect(await room.disk(SCHEMA_Z.file)).toBe(other);
  });

  it.each<[string, (room: SheetRoom) => Promise<unknown>]>([
    ['the next diagram is renamed', (room) => room.session.rename(SCHEMA_Z.id, 'New')],
    ['the diagram left is deleted', (room) => room.session.remove(SCHEMA_X.id)],
  ])('%s while it is written: the bar not seen yet stands', async (_what, confirm) => {
    const room = await editedOver();
    const held = park(room, 'writeText', SHEET);

    room.session.select(SCHEMA_Z.id);
    await held.reached;
    expect({ bar: barNow(room), isBusy: room.session.getSnapshot().isBusy }).toEqual({
      bar: null,
      isBusy: true,
    });
    const confirmed = confirm(room);

    held.go();
    expect(await confirmed).toMatchObject({ ok: true });

    await expectSheetCopies(room, { files: [foreign()] });
    expect(barNow(room)).toBe(room.sheetBars[0]);
  });

  it('the window is closed: no question, and the copy is there', async () => {
    const room = await editedOver();
    const { closeWindow, windowAsked } = guardedWindow(room.session, { autosave: true });
    const request = closeWindow();

    await waitUntil(() => expect(request.state).toBe('closed'));

    expect(windowAsked).not.toContain('unsaved');
    expect(await sheetCopies(room)).toEqual([latin(foreign())]);
    expect(await placeOnDisk(room)).toBe(50);
  });

  it('to the projects: the copy is there, and the project opened anew has no bar', async () => {
    const room = await editedOver();

    room.session.leave();
    await waitUntil(async () => expect(await placeOnDisk(room)).toBe(50));
    await waitUntil(() => expect(room.status()).toBe('saved'));
    await openAgain(room);

    expect(await sheetCopies(room)).toEqual([latin(foreign())]);
    expect(barNow(room)).toBeNull();
    expect(room.sheetBars).toEqual([]);
  });
});

it('the copy is no diagram of the project and outlives the deletion of its diagram', async () => {
  const room = await openSheetRoom();

  await putSheet(room);
  await saveMove(room, 50);
  const [copy = 'no copy'] = await sheetCopyNames(room);

  await openAgain(room);
  const names = () => room.session.getSnapshot().project.manifest.schemas.map(({ name }) => name);

  expect(names()).toEqual(['x', 'z']);
  expect(await room.session.create('x.new')).toMatchObject({ ok: true });
  expect(names()).toEqual(['x', 'z', 'x.new']);
  expect(room.open().schemaId).not.toBe(SCHEMA_X.id);
  expect(await room.session.remove(SCHEMA_X.id)).toMatchObject({ ok: true });

  expect(names()).toEqual(['z', 'x.new']);
  expect(await room.disk(copy)).toBe(latin(foreign()));
  expect({ sheet: await room.disk(SHEET), contracts: await room.disk() }).toEqual({
    sheet: undefined,
    contracts: undefined,
  });
});

it('an edge turned round goes over the changed sheet with one copy, both files are written', async () => {
  const room = await openSheetRoom();

  await putSheet(room);
  await reverse(room);
  await room.save();

  await expectSheetCopies(room, { files: [foreign()] });
  expect(await sourceOnDisk(room)).toBe('n_2');
  expect(await room.disk()).toContain('"to": "A"');
});
