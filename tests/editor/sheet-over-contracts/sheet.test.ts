// @vitest-environment node
// What a person who edits the sheet meets while a contracts file lies in its place: the refusals, the ways out of the
// diagram, and how the next save goes once the files are put in order.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanUp } from '@tests/editor/contracts-outside/support';
import {
  MANIFEST,
  OWN_CONTRACTS,
  OTHER_CONTRACTS,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  createRoom,
  dropEntry,
  errorOf,
  expectRefused,
  guardedWindow,
  lastError,
  lay,
  nameNode,
  question,
  refusalOf,
  shownNames,
  untilTried,
  waitUntil,
  writtenNames,
} from './support';
import type { Room } from './support';

const MOVED = 'schemas/moved.json';

afterEach(cleanUp);

/** Autosave has refused the first edit. `own` is the sheet as it lay before. */
async function openRefused(content = OTHER_CONTRACTS) {
  const room = await createRoom({ autosave: true });
  const own = await room.world.get(SHEET);
  const files = await lay(room, { sheet: content });

  nameNode(room, 'first');
  await untilTried(room, 'error');

  return { room, own, files };
}

async function leaveTo(room: Room, id: string): Promise<void> {
  room.session.select(id);
  await waitUntil(() => expect(question(room)).not.toBeNull());
}

describe('the refusals', () => {
  it('a second edit and a press of "Save" are refused again, both edits stay', async () => {
    const { room, files } = await openRefused();

    await expectRefused(room, { schemaId: SCHEMA_Z.id, files });
    room.calls.log = [];
    nameNode(room, 'second', 'n_2');
    await untilTried(room, 'error');
    await expectRefused(room, { schemaId: SCHEMA_Z.id, files });
    await room.save();
    await expectRefused(room, { schemaId: SCHEMA_Z.id, files });

    expect(shownNames(room)).toEqual(['first', 'second', 'Books']);
    expect(room.calls.log.filter((call) => /^(write|remove|mkdir)/.test(call))).toEqual([]);
  });

  it('an edit made while the refused save runs is tried too, and is refused', async () => {
    const room = await createRoom({ autosave: true });
    const files = await lay(room, { sheet: OWN_CONTRACTS });

    room.calls.before('readBytes', SHEET, () => nameNode(room, 'second', 'n_2'));
    nameNode(room, 'first');
    await waitUntil(() =>
      expect(room.calls.log.filter((call) => call === `readBytes ${SHEET}`)).toHaveLength(2),
    );
    await untilTried(room, 'error');

    await expectRefused(room, { schemaId: SCHEMA_X.id, files });
    expect(shownNames(room)).toEqual(['first', 'second', 'Books']);
  });

  it('the edit is still there after "Undo" and "Redo"', async () => {
    const { room, own, files } = await openRefused();

    room.editor().undo();
    room.editor().redo();
    expect(shownNames(room)[0]).toBe('first');
    expect(await room.world.snap()).toEqual(files);
    await room.world.put(SHEET, own);
    await room.save();

    expect((await writtenNames(room))[0]).toBe('first');
  });

  it('each call to the disk fails in its turn: the contracts are never written over', async () => {
    const room = await createRoom();
    const files = await lay(room, { sheet: OTHER_CONTRACTS });

    nameNode(room, 'first');
    await room.save();
    const total = room.calls.log.length;

    expect(total).toBe(2);

    for (let i = 1; i <= total; i++) {
      const broken = room.calls.log.length + i;

      room.calls.fails = (_, at) => at === broken;
      await room.save();
      room.calls.fails = null;
      expect(room.status()).toBe('error');
      expect(await room.world.snap()).toEqual(files);
    }

    await room.save();
    await expectRefused(room, { schemaId: SCHEMA_Z.id, files });
  });
});

type Way = 'opens another diagram' | 'closes the window';

const WAYS: Way[] = ['opens another diagram', 'closes the window'];

describe.each(WAYS)('the person %s', (way) => {
  function start(room: Room) {
    const guarded = guardedWindow(room.session, { autosave: true });

    if (way === 'opens another diagram') {
      room.session.select(SCHEMA_Z.id);

      return {
        asked: () => errorOf(question(room)?.error),
        cancel: () => room.session.answerLeave('cancel'),
        isGone: () => room.session.getSnapshot().session?.schemaId === SCHEMA_Z.id,
        questions: () => (question(room) === null ? 0 : 1),
      };
    }

    const request = guarded.closeWindow();

    return {
      asked: () => (guarded.window() === null ? undefined : lastError(room)),
      cancel: () => guarded.guard.answer('cancel'),
      isGone: () => request.state === 'closed',
      questions: () => guarded.windowAsked.length,
    };
  }

  it('is asked with the reason, "Cancel" keeps the edit', async () => {
    const { room, files } = await openRefused();
    const leaving = start(room);

    await waitUntil(() => expect(leaving.asked()).toMatchObject(refusalOf(room, SCHEMA_Z.id)));
    leaving.cancel();
    await waitUntil(() => expect(leaving.asked()).toBeUndefined());

    expect(leaving.isGone()).toBe(false);
    expect(room.open().schemaId).toBe(SCHEMA_X.id);
    expect(shownNames(room)[0]).toBe('first');
    expect(await room.world.snap()).toEqual(files);
  });

  it.each(['the contracts file is taken away', 'the sheet is put back'])(
    'after %s: leaves with no question, the edit is written',
    async (mended) => {
      const { room, own } = await openRefused();

      await (mended === 'the sheet is put back'
        ? room.world.put(SHEET, own)
        : room.world.remove(SHEET));
      const leaving = start(room);

      await waitUntil(() => expect(leaving.isGone()).toBe(true));

      expect(leaving.questions()).toBe(0);
      expect((await writtenNames(room))[0]).toBe('first');
      expect(await room.world.fileOf(SCHEMA_X.id)).toBe(SHEET);
    },
  );
});

describe('the files are put in order', () => {
  it.each([
    ['taken away', 'autosave'],
    ['taken away', '"Save"'],
    ['replaced by the sheet', 'autosave'],
    ['replaced by the sheet', '"Save"'],
  ])('the contracts file is %s: %s writes the edits', async (mended, way) => {
    const { room, own } = await openRefused();

    await (mended === 'taken away' ? room.world.remove(SHEET) : room.world.put(SHEET, own));
    room.calls.log = [];

    if (way === 'autosave') {
      nameNode(room, 'second', 'n_2');
      await untilTried(room, 'saved');
    } else {
      await room.save();
    }

    const second = way === 'autosave' ? 'second' : 'Ledger';

    expect({ status: room.status(), error: room.open().persistence.lastError }).toEqual({
      status: 'saved',
      error: null,
    });
    expect(await writtenNames(room)).toEqual(['first', second, 'Books']);
    expect(await room.world.fileOf(SCHEMA_X.id)).toBe(SHEET);
  });

  it.each(['cancel', 'save'] as const)(
    'the sheet is put back under the question, the answer is %s: nothing is lost',
    async (answer) => {
      const { room, own } = await openRefused();

      await leaveTo(room, SCHEMA_Z.id);
      await room.world.put(SHEET, own);
      room.session.answerLeave(answer);

      if (answer === 'save') {
        await waitUntil(() =>
          expect(room.session.getSnapshot().session?.schemaId).toBe(SCHEMA_Z.id),
        );
      } else {
        await room.save();
        expect(room.status()).toBe('saved');
      }

      expect((await writtenNames(room))[0]).toBe('first');
    },
  );

  it('contracts are laid once more after a save: refused again', async () => {
    const { room, own } = await openRefused();

    await room.world.put(SHEET, own);
    await room.save();
    const files = await lay(room, { sheet: OWN_CONTRACTS });

    nameNode(room, 'third');
    room.calls.log = [];
    await room.save();

    await expectRefused(room, { schemaId: SCHEMA_X.id, files });
  });
});

describe('project.json changes', () => {
  it('the entry is gone: the sheet goes under the next name', async () => {
    const room = await createRoom();

    await lay(room, { sheet: OTHER_CONTRACTS });
    await dropEntry(room);
    nameNode(room, 'first');
    await room.save();

    expect(room.status()).toBe('saved');
    expect(await room.world.fileOf(SCHEMA_X.id)).toBe('schemas/x-2.json');
    expect((await writtenNames(room, 'schemas/x-2.json'))[0]).toBe('first');
    expect(await room.world.get(SHEET)).toBe(OTHER_CONTRACTS);
  });

  it('it names a contracts file in the middle of a save: the sheet stays unsaved', async () => {
    const room = await createRoom();

    await room.world.put(MOVED, OTHER_CONTRACTS);
    room.calls.before('writeText', SHEET, () =>
      room.world.edit((all) =>
        all.map((entry) => (entry.id === SCHEMA_X.id ? { ...entry, file: MOVED } : entry)),
      ),
    );
    nameNode(room, 'first');
    await room.save();

    expect({ status: room.status(), error: lastError(room) }).toEqual({
      status: 'error',
      error: {
        ...refusalOf(room, SCHEMA_Z.id, MOVED),
        foreignAt: 'schema',
        isSchemaWritten: true,
        hasSchemaMoved: true,
      },
    });
    expect(room.open().persistence.hasUnsavedChanges()).toBe(true);
    expect(await room.world.get(MOVED)).toBe(OTHER_CONTRACTS);
    expect(await room.world.fileOf(SCHEMA_X.id)).toBe(MOVED);
    expect((await writtenNames(room))[0]).toBe('first');
  });

  it('it is not JSON: it is named, the contracts are kept', async () => {
    const room = await createRoom();

    await lay(room, { sheet: OTHER_CONTRACTS });
    await room.world.put(MANIFEST, '{oops');
    const files = await room.world.snap();

    nameNode(room, 'first');
    await room.save();

    expect(lastError(room)).toMatchObject({ code: 'manifest_unreadable' });
    expect(await room.world.snap()).toEqual(files);
  });
});
