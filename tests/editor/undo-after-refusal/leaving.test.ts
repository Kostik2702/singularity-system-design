// @vitest-environment node
// The ways out of a diagram whose refused edit is undone: what is asked, what every answer does, and what is met at
// the return.
import { afterEach, describe, expect, it } from 'vitest';
import {
  GIT_SHEET,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  OWN_CONTRACTS,
  PLACES,
  SAVED,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  cleanUp,
  dropEntry,
  editPart,
  enterRoom,
  expectAsksToClose,
  fileOf,
  createCall,
  guardedWindow,
  latin,
  lay,
  question,
  refusedWith,
  refuseThenUndo,
  shownNames,
  toldBy,
  undo,
  waitUntil,
  writesIn,
} from './support';
import type { EditedPart, Room } from './support';

afterEach(cleanUp);

const ORPHAN_CONTRACTS = fileOf({ z1: [createCall('z')] }, 'sch_gone');

const FOREIGN: Record<EditedPart, string> = { sheet: OTHER_SHEET, contracts: OTHER_CONTRACTS };
const PARTS: EditedPart[] = ['sheet', 'contracts'];

function refuse(part: EditedPart): Promise<Room> {
  return refuseThenUndo({ part, files: { [PLACES[part]]: FOREIGN[part] } });
}

async function askedOn(room: Room, id = SCHEMA_Z.id): Promise<void> {
  room.session.select(id);
  await waitUntil(() => expect(question(room)).not.toBeNull());
}

async function goTo(room: Room, id: string): Promise<void> {
  room.session.select(id);

  await waitUntil(() => {
    expect(room.session.getSnapshot().isBusy).toBe(false);
    expect(room.open().schemaId).toBe(id);
  });
}

describe('"Don\'t save" lets go and touches nothing', () => {
  it.each(PARTS)('%s, another diagram is opened', async (part) => {
    const room = await refuse(part);
    const files = await room.world.snap();

    await askedOn(room);
    room.session.answerLeave('discard');
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));

    expect(await room.world.snap()).toEqual(files);
    expect(writesIn(room)).toEqual([]);
    expect(room.shown.map(({ kind }) => kind)).not.toContain('unsaved');
    expect(toldBy(room)).toEqual(SAVED);
  });

  it.each(PARTS)('%s, back to the projects', async (part) => {
    const room = await refuse(part);

    room.session.leave();
    await waitUntil(() => expect(question(room)).not.toBeNull());
    room.session.answerLeave('discard');
    await waitUntil(() => expect(room.session.getSnapshot().leaveQuestion).toBeNull());
    await waitUntil(() => expect(room.session.unsavedWork.hasUnsavedChanges()).toBe(false));

    expect(writesIn(room)).toEqual([]);
    expect(await room.disk(PLACES[part])).toBe(latin(FOREIGN[part]));
  });

  it.each(PARTS)('%s, the window is closed', async (part) => {
    const room = await refuse(part);
    const guarded = guardedWindow(room.session, { autosave: false });
    const request = guarded.closeWindow();

    await waitUntil(() => expect(guarded.window()).toBe('unsaved'));
    guarded.guard.answer('discard');
    await waitUntil(() => expect(request.state).toBe('closed'));

    expect(guarded.windowAsked).toEqual(['unsaved']);
    expect(writesIn(room)).toEqual([]);
    expect(await room.disk(PLACES[part])).toBe(latin(FOREIGN[part]));
  });
});

describe('"Save" while somebody else is there still', () => {
  it('another diagram: X stays open, the next try asks again', async () => {
    const room = await refuse('sheet');

    await askedOn(room);
    room.session.answerLeave('save');
    await waitUntil(() => expect(room.notice()?.kind).toBe('unsaved'));

    expect(room.open().schemaId).toBe(SCHEMA_X.id);
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    await askedOn(room);
    expect(question(room)?.hasHalfSavedLink ?? false).toBe(false);
    expect(await room.disk(SHEET)).toBe(latin(OTHER_SHEET));
    expect(writesIn(room)).toEqual([]);
  });

  it('the window: it stays, asks again with the reason, then lets go', async () => {
    const room = await refuse('sheet');
    const guarded = guardedWindow(room.session, { autosave: false });
    const request = guarded.closeWindow();

    await waitUntil(() => expect(guarded.window()).toBe('unsaved'));
    guarded.guard.answer('save');
    await waitUntil(() => expect(guarded.guard.getState().error).toBeTruthy());

    expect(request.state).toBe('deciding');
    expect(guarded.window()).toBe('unsaved');
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    guarded.guard.answer('discard');
    await waitUntil(() => expect(request.state).toBe('closed'));
    expect(writesIn(room)).toEqual([]);
  });
});

describe('the return after "Don\'t save" begins with the disk', () => {
  it('the sheet: X does not open, the message says why', async () => {
    const room = await refuse('sheet');

    await askedOn(room);
    room.session.answerLeave('discard');
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
    room.session.select(SCHEMA_X.id);
    await waitUntil(() => expect(room.notice()?.kind).toBe('load'));

    expect(room.notice()).toMatchObject({ name: 'x', error: { path: room.world.path(SHEET) } });
    expect(room.open().schemaId).toBe(SCHEMA_Z.id);
    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.disk(SHEET)).toBe(latin(OTHER_SHEET));
  });

  it('the contracts: X opens as saved, its contracts are locked with the reason', async () => {
    const room = await refuse('contracts');

    await askedOn(room);
    room.session.answerLeave('discard');
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
    await goTo(room, SCHEMA_X.id);
    expect(toldBy(room)).toEqual(SAVED);
    await room.enter();

    expect(room.phase()).toBe('blocked');
    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.disk()).toBe(latin(OTHER_CONTRACTS));
  });

  it('the other diagram does not open: X is there with its error', async () => {
    const room = await refuse('sheet');

    await lay(room, { [SCHEMA_Z.file]: '{oops' });
    await askedOn(room);
    room.session.answerLeave('discard');
    await waitUntil(() => expect(room.notice()?.kind).toBe('load'));

    expect(room.open().schemaId).toBe(SCHEMA_X.id);
    expect(shownNames(room)[0]).toBe('Web');
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    await expectAsksToClose(room);
  });
});

describe('autosave is on and the sheet came back as another version', () => {
  it.each(['another diagram', 'the window'])('%s: no question, the sheet stays', async (way) => {
    const room = await enterRoom({ autosave: true });

    await lay(room, { [SHEET]: OTHER_SHEET });
    editPart(room, 'sheet');
    await waitUntil(() => expect(room.status()).toBe('error'));
    undo(room);
    room.calls.log = [];

    // The one try of the timer after "Undo"
    await waitUntil(() => {
      expect(room.calls.log).toContain(`readBytes ${SHEET}`);
      expect(room.status()).toBe('error');
    });

    await lay(room, { [SHEET]: GIT_SHEET });

    if (way === 'another diagram') {
      await goTo(room, SCHEMA_Z.id);
      expect(room.shown.map(({ kind }) => kind)).not.toContain('unsaved');
    } else {
      const guarded = guardedWindow(room.session, { autosave: true });
      const request = guarded.closeWindow();

      await waitUntil(() => expect(request.state).toBe('closed'));
      expect(guarded.windowAsked).toEqual([]);
    }

    expect(await room.disk(SHEET)).toBe(latin(GIT_SHEET));
  });
});

describe('a new diagram is made and its question answered "Don\'t save"', () => {
  it.each([
    ['another version of the sheet', GIT_SHEET],
    ['a contracts file', OTHER_CONTRACTS],
    ['the sheet of another diagram', OTHER_SHEET],
  ])('%s lies there: the new one is open', async (_, place) => {
    const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_CONTRACTS } });

    await dropEntry(room);
    await lay(room, { [SHEET]: place });
    const creation = room.session.create('Fresh');

    await waitUntil(() => expect(question(room)).not.toBeNull());
    room.session.answerLeave('discard');
    await creation;
    await waitUntil(() => expect(room.open().schemaId).not.toBe(SCHEMA_X.id));

    const { project, session } = room.session.getSnapshot();
    const names = project.manifest.schemas.map(({ name }) => name);

    expect(names).toContain('Fresh');
    expect(project.manifest.schemas.find(({ id }) => id === session?.schemaId)?.name).toBe('Fresh');
    expect(await room.disk(SHEET)).toBe(latin(place));
  });
});

/** "Fresh" is made and "Don't save" pressed, with the sheet of X unreadable from then on or not. */
async function createDiscarding(room: Room, { isBroken }: { isBroken: boolean }): Promise<string> {
  await dropEntry(room);
  const creation = room.session.create('Fresh');

  await waitUntil(() => expect(question(room)).not.toBeNull());

  if (isBroken) {
    room.calls.fails = (entry) => entry === `readBytes ${SHEET}`;
  }

  room.session.answerLeave('discard');
  await creation;
  await waitUntil(() => expect(room.session.getSnapshot().isBusy).toBe(false));
  const { schemas } = room.session.getSnapshot().project.manifest;

  return schemas.find(({ name }) => name === 'Fresh')?.id ?? 'not made';
}

describe('the reason changes around the making of a new diagram', () => {
  it('refused for the sheet by a contract, then the disk fails: the new one is open', async () => {
    const room = await refuseThenUndo({ part: 'contracts', files: { [SHEET]: OTHER_CONTRACTS } });
    const id = await createDiscarding(room, { isBroken: true });

    expect(room.open().schemaId).toBe(id);
  });

  it('refused for the first time after the answer: the new one is open', async () => {
    const room = await enterRoom();

    editPart(room, 'sheet');
    await lay(room, { [SHEET]: OTHER_CONTRACTS });
    const id = await createDiscarding(room, { isBroken: false });

    expect(room.open().schemaId).toBe(id);
    expect(await room.disk(SHEET)).toBe(latin(OTHER_CONTRACTS));
  });

  it('the last try failed at the disk over contracts of X: X stays with its error, the new one opens from the list', async () => {
    const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OWN_CONTRACTS } });

    room.calls.failNext('readBytes', SHEET);
    await room.save();
    expect(room.error()).toBe('io');
    const id = await createDiscarding(room, { isBroken: false });

    expect(room.open().schemaId).toBe(SCHEMA_X.id);
    expect(toldBy(room)).toMatchObject({ status: 'error', code: 'io', isUnsaved: true });
    expect(shownNames(room)[0]).toBe('Web');
    await askedOn(room, id);
    room.session.answerLeave('discard');
    await waitUntil(() => expect(room.open().schemaId).toBe(id));
    expect(await room.disk(SHEET)).toBe(latin(OWN_CONTRACTS));
  });

  it.each([
    ['another diagram', OTHER_CONTRACTS],
    ['a diagram outside the project', ORPHAN_CONTRACTS],
  ])(
    'the last try failed at the disk over contracts of %s: the new one is open, X is gone',
    async (_, content) => {
      const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: content } });

      room.calls.failNext('readBytes', SHEET);
      await room.save();
      expect(room.error()).toBe('io');
      const id = await createDiscarding(room, { isBroken: false });

      expect(room.open().schemaId).toBe(id);
      expect({
        entry: await room.world.fileOf(SCHEMA_X.id),
        lying: await room.disk(SHEET),
      }).toEqual({ entry: undefined, lying: latin(content) });
    },
  );
});
