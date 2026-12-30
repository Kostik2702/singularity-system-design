import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { nextTask } from '@/storage/testing/tasks';
import { sessionState } from '@/features/editor/screen/test-support';
import {
  holdSchemaFile,
  setup,
  opened,
  edit,
} from '@/features/editor/screen/testing/opened-project';

afterEach(() => vi.restoreAllMocks());

// One rule for every way off a schema: the way out, a switch, a new schema.
describe('the question before the open schema is left', () => {
  const writes = (storage: ScriptedStorage) =>
    storage.log.filter((call) => call.op === 'writeText').length;
  /** The three ways off the open schema, each with the effect that shows it was taken. */
  const ways = {
    leave: {
      start: (session: ProjectSession) => session.leave(),
      taken: (context: { onLeave: ReturnType<typeof vi.fn> }) =>
        context.onLeave.mock.calls.length === 1,
    },
    select: {
      start: (session: ProjectSession, ids: string[]) => session.select(ids[1]!),
      taken: (_: unknown, session: ProjectSession, ids: string[]) =>
        opened(session).schemaId === ids[1],
    },
    create: {
      start: (session: ProjectSession) => session.create('Gamma'),
      taken: (_: unknown, session: ProjectSession) =>
        sessionState(session).project.manifest.schemas.length === 3,
    },
  } as const;
  const wayNames = Object.keys(ways) as (keyof typeof ways)[];

  describe.each(wayNames)('%s, autosave off, something unsaved', (way) => {
    it('asks and does nothing else: no write, nothing taken, not busy', async () => {
      const context = await setup();
      const { session, ids, storage } = context;
      const first = opened(session);

      edit(session, 'Edited');
      const before = writes(storage);

      ways[way].start(session, ids);
      await nextTask();

      expect(sessionState(session).leaveQuestion).toEqual({ name: 'Alpha', error: null });
      expect(sessionState(session)).toMatchObject({ isBusy: false, notice: null });
      expect(writes(storage)).toBe(before);
      expect(ways[way].taken(context, session, ids)).toBe(false);
      expect(opened(session)).toBe(first);
    });

    it('"save" writes, then takes the way once; the question is gone', async () => {
      const context = await setup();
      const { session, ids, nodesOnDisk, onDisk } = context;

      opened(session)
        .store.getState()
        .dispatch({
          type: 'addNode',
          args: { id: 'n1', type: 'cache', name: 'Kept', position: { x: 0, y: 0 } },
        });
      ways[way].start(session, ids);

      session.answerLeave('save');
      await nextTask();

      expect(sessionState(session).leaveQuestion).toBeNull();
      expect(ways[way].taken(context, session, ids)).toBe(true);
      expect(await nodesOnDisk(ids[0]!)).toEqual(['n1']);
      expect((await onDisk())[0]).toMatchObject({ id: ids[0], inFile: 'Alpha' });
    });

    it('"discard" takes the way and the edit never reaches the disk: not by the way, not by dispose, not by a close', async () => {
      const context = await setup();
      const { session, ids, storage, nodesOnDisk, requestClose } = context;
      const first = opened(session);

      first.store.getState().dispatch({
        type: 'addNode',
        args: { id: 'n1', type: 'cache', name: 'Dropped', position: { x: 0, y: 0 } },
      });
      ways[way].start(session, ids);
      const before = writes(storage);
      const schemaWrites = () =>
        storage.log.filter((call) => call.op === 'writeText' && call.path.includes(`/${ids[0]}`))
          .length;
      const schemaBefore = schemaWrites();

      session.answerLeave('discard');
      await nextTask();
      session.dispose();
      await requestClose().result;
      await nextTask();

      expect(ways[way].taken(context, session, ids)).toBe(true);
      expect(sessionState(session).leaveQuestion).toBeNull();
      expect(schemaWrites()).toBe(schemaBefore);
      expect(await nodesOnDisk(ids[0]!)).toEqual([]);

      if (way === 'leave') {
        expect(writes(storage)).toBe(before);
        expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
      }
    });

    it('"cancel" (and Esc) changes nothing: session, edit and busy stay', async () => {
      const context = await setup();
      const { session, ids, storage, onLeave } = context;
      const first = opened(session);

      edit(session, 'Edited');
      const before = writes(storage);

      ways[way].start(session, ids);

      session.answerLeave('cancel');
      await nextTask();

      expect(sessionState(session)).toMatchObject({
        leaveQuestion: null,
        isBusy: false,
        notice: null,
      });
      expect(opened(session)).toBe(first);
      expect(first.persistence.hasUnsavedChanges()).toBe(true);
      expect(writes(storage)).toBe(before);
      expect(onLeave).not.toHaveBeenCalled();
      expect(sessionState(session).project.manifest.schemas).toHaveLength(2);
    });

    it('a second request while the question is open does not open another', async () => {
      const context = await setup();
      const { session, ids, onLeave } = context;

      edit(session, 'Edited');
      ways[way].start(session, ids);
      const question = sessionState(session).leaveQuestion;

      ways[way].start(session, ids);
      session.leave();
      expect(sessionState(session).leaveQuestion).toBe(question);

      session.answerLeave('discard');
      session.answerLeave('discard'); // The question is gone: ignored
      await nextTask();
      expect(onLeave.mock.calls.length).toBeLessThanOrEqual(1);
    });
  });

  describe.each(wayNames)('%s, nothing unsaved', (way) => {
    it.each([false, true])('no question with autosave %s', async (autosave) => {
      const context = await setup({ autosave });
      const { session, ids } = context;

      ways[way].start(session, ids);
      expect(sessionState(session).leaveQuestion).toBeNull();
      await nextTask();
      expect(sessionState(session).leaveQuestion).toBeNull();
      expect(ways[way].taken(context, session, ids)).toBe(true);
    });

    it('no question right after "save" either', async () => {
      const context = await setup();
      const { session, ids } = context;

      edit(session, 'Edited');
      await opened(session).persistence.save();
      ways[way].start(session, ids);
      await nextTask();
      expect(sessionState(session).leaveQuestion).toBeNull();
      expect(ways[way].taken(context, session, ids)).toBe(true);
    });
  });

  describe.each(wayNames)('%s, autosave on', (way) => {
    it('saves quietly and takes the way: no question', async () => {
      const context = await setup({ autosave: true });
      const { session, ids, nodesOnDisk } = context;

      opened(session)
        .store.getState()
        .dispatch({
          type: 'addNode',
          args: { id: 'n1', type: 'cache', name: 'Kept', position: { x: 0, y: 0 } },
        });
      ways[way].start(session, ids);
      await nextTask();

      expect(sessionState(session).leaveQuestion).toBeNull();
      expect(ways[way].taken(context, session, ids)).toBe(true);
      expect(await nodesOnDisk(ids[0]!)).toEqual(['n1']);
    });

    it('a write that fails: asks, with the error, and stays', async () => {
      const context = await setup({ autosave: true });
      const { session, ids, storage } = context;
      const first = opened(session);

      edit(session, 'Edited');
      storage.failOn('writeText', { match: () => true, times: Infinity });

      ways[way].start(session, ids);
      await nextTask();

      expect(sessionState(session).leaveQuestion?.name).toBe('Alpha');
      expect(sessionState(session).leaveQuestion?.error).toBeInstanceOf(Error);
      expect(sessionState(session)).toMatchObject({ isBusy: false, notice: null });
      expect(opened(session)).toBe(first);
      expect(ways[way].taken(context, session, ids)).toBe(false);
    });

    it('a failed write, "cancel": stays, no notice', async () => {
      const context = await setup({ autosave: true });
      const { session, ids, storage } = context;

      edit(session, 'Edited');
      storage.failOn('writeText', { match: () => true, times: Infinity });
      ways[way].start(session, ids);
      await nextTask();

      session.answerLeave('cancel');
      await nextTask();

      expect(sessionState(session)).toMatchObject({
        leaveQuestion: null,
        notice: null,
        isBusy: false,
      });
      expect(ways[way].taken(context, session, ids)).toBe(false);
    });

    it('a failed write, "save" that fails again: stays with the unsaved notice', async () => {
      const context = await setup({ autosave: true });
      const { session, ids, storage } = context;

      edit(session, 'Edited');
      storage.failOn('writeText', { match: () => true, times: Infinity });
      ways[way].start(session, ids);
      await nextTask();

      session.answerLeave('save');
      await nextTask();

      expect(sessionState(session).notice).toEqual({ kind: 'unsaved' });
      expect(ways[way].taken(context, session, ids)).toBe(false);
    });

    it('a failed write, "discard": takes the way and writes nothing more, also at dispose', async () => {
      const context = await setup({ autosave: true });
      const { session, ids, storage, requestClose } = context;

      edit(session, 'Edited');
      // The write of the autosave and the retry of the leave
      storage.failOn('writeText', { match: () => true, times: 2 });
      ways[way].start(session, ids);
      await nextTask();
      expect(sessionState(session).leaveQuestion).not.toBeNull();
      const before = writes(storage);

      session.answerLeave('discard');
      await nextTask();
      session.dispose();
      await requestClose().result;
      await nextTask();

      expect(ways[way].taken(context, session, ids)).toBe(true);

      if (way === 'leave') {
        expect(writes(storage)).toBe(before);
      }
    });
  });

  it('"save" that works after a failed write takes the way (the retry is the save)', async () => {
    const { session, storage, onLeave } = await setup({ autosave: true });

    edit(session, 'Edited');
    // The write of the autosave and the retry of the leave
    storage.failOn('writeText', { match: () => true, times: 2 });
    session.leave();
    await nextTask();
    expect(sessionState(session).leaveQuestion?.error).toBeInstanceOf(Error);

    session.answerLeave('save');
    await nextTask();

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(sessionState(session).notice).toBeNull();
  });

  it('the question does not hold busy or the running operation: it is asked outside exclusive', async () => {
    const { session, onLeave } = await setup();

    edit(session, 'Edited');
    session.leave();
    expect(sessionState(session).isBusy).toBe(false);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('the name in the question is the current one of the list, not the editor copy', async () => {
    const { session, ids } = await setup();

    session.rename(ids[0]!, 'Renamed');
    await nextTask();
    edit(session, 'Edited');
    session.leave();
    expect(sessionState(session).leaveQuestion?.name).toBe('Renamed');
  });

  describe('the close of the window meets the question', () => {
    it('a close request answers an open question as "cancel" and does not hang', async () => {
      const { session, onLeave, requestClose } = await setup();

      edit(session, 'Edited');
      session.leave();
      expect(sessionState(session).leaveQuestion).not.toBeNull();

      const close = requestClose();

      await close.result;

      expect(sessionState(session).leaveQuestion).toBeNull();
      expect(onLeave).not.toHaveBeenCalled();
      expect(session.unsavedWork.hasUnsavedChanges()).toBe(true);
      expect(sessionState(session).isBusy).toBe(false);
    });

    it('a late answer to the closed question is ignored: no way taken, no write', async () => {
      const { session, storage, onLeave, requestClose } = await setup();

      edit(session, 'Edited');
      session.leave();
      await requestClose().result;
      const before = writes(storage);

      session.answerLeave('save');
      await nextTask();

      expect(onLeave).not.toHaveBeenCalled();
      expect(writes(storage)).toBe(before);
    });

    it('a question opened by the quiet save that failed is closed by a close request that came meanwhile', async () => {
      const { session, storage, onLeave, requestClose } = await setup({ autosave: true });

      edit(session, 'Edited');
      const file = holdSchemaFile(storage);

      session.leave(); // The quiet save runs, held
      await file.reached;
      storage.failOn('writeText', { match: () => true, times: Infinity });
      const close = requestClose();

      file.release(); // ... the held write goes through, the autosave retry fails: the save fails
      await close.result;
      await nextTask();

      expect(sessionState(session).leaveQuestion).toBeNull();
      expect(sessionState(session).isBusy).toBe(false);
      expect(onLeave.mock.calls.length).toBeLessThanOrEqual(1);
    });

    it('"save" answered, then a close request: it waits for that operation, and the schema is written once', async () => {
      const { session, storage, onLeave, requestClose } = await setup();

      edit(session, 'Edited');
      session.leave();
      const schemaWrites = () =>
        storage.log.filter((call) => call.op === 'writeText' && call.path.includes('/schemas/'))
          .length;
      const before = schemaWrites();
      const file = holdSchemaFile(storage);

      session.answerLeave('save');
      await file.reached;
      const close = requestClose();

      await nextTask();
      expect(close.settled()).toBe(false);

      file.release();
      await close.result;

      expect(onLeave).toHaveBeenCalledTimes(1);
      expect(schemaWrites() - before).toBe(1);
      expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
    });

    it('"discard" answered, then a close request: the changes count as given up and are not written', async () => {
      const { session, storage, onLeave, requestClose } = await setup();

      edit(session, 'Edited');
      session.leave();
      session.answerLeave('discard');
      const before = writes(storage);
      const close = requestClose();

      await close.result;
      await nextTask();

      expect(onLeave).toHaveBeenCalledTimes(1);
      expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
      await session.unsavedWork.save();
      expect(writes(storage)).toBe(before);
    });

    it('a close that is refused takes the freeze back; the screen takes edits and asks again', async () => {
      const { session, onLeave } = await setup();

      edit(session, 'Edited');
      session.leave();
      session.answerLeave('cancel');
      session.unsavedWork.freeze();
      session.unsavedWork.unfreeze();
      edit(session, 'Again');
      expect(opened(session).store.getState().schema.name).toBe('Again');

      session.leave();
      expect(sessionState(session).leaveQuestion).not.toBeNull();
      expect(onLeave).not.toHaveBeenCalled();
    });
  });
});

describe('the draft of the contracts view', () => {
  /** Any change of the document stands for the committed draft. */
  const commit = (session: ProjectSession) =>
    opened(session)
      .store.getState()
      .dispatch({
        type: 'addNode',
        args: { id: 'typed', type: 'cache', name: 'typed', position: { x: 0, y: 0 } },
      });

  it('hasUnsavedChanges and flush put the draft into the document first; a draft that changes nothing leaves it clean', async () => {
    const { session, ids, nodesOnDisk, requestClose } = await setup({ autosave: true });

    expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);

    const none = vi.fn();

    session.unsavedWork.setDraftFlusher(none);
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
    expect(none).toHaveBeenCalledTimes(1);

    session.unsavedWork.setDraftFlusher(() => commit(session));
    const close = requestClose();

    await close.result;
    expect(await nodesOnDisk(ids[0]!)).toEqual(['typed']);
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
  });

  it('without autosave the put draft counts as unsaved at the first question', async () => {
    const { session } = await setup({ autosave: false });

    session.unsavedWork.setDraftFlusher(() => commit(session));
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(true);
  });

  it('the guard holds and lets go of the draft through the same hook; questions and flushes ask for "leave"', async () => {
    const { session, requestClose } = await setup({ autosave: false });
    const flusher = vi.fn();

    session.unsavedWork.setDraftFlusher(flusher);
    session.unsavedWork.holdDrafts();
    expect(flusher).toHaveBeenLastCalledWith('hold');
    session.unsavedWork.hasUnsavedChanges();
    expect(flusher).toHaveBeenLastCalledWith('leave');
    await session.unsavedWork.flush();
    expect(flusher).toHaveBeenLastCalledWith('leave');
    session.unsavedWork.releaseDrafts();
    expect(flusher).toHaveBeenLastCalledWith('release');
    session.unsavedWork.setDraftFlusher(null);
    flusher.mockClear();
    session.unsavedWork.holdDrafts();
    session.unsavedWork.releaseDrafts();
    await requestClose().result;
    expect(flusher).not.toHaveBeenCalled();
  });

  it('a hook that was taken off is not called any more', async () => {
    const { session, requestClose } = await setup({ autosave: false });
    const flusher = vi.fn();

    session.unsavedWork.setDraftFlusher(flusher);
    session.unsavedWork.setDraftFlusher(null);
    session.unsavedWork.hasUnsavedChanges();
    await requestClose().result;
    expect(flusher).not.toHaveBeenCalled();
  });
});

describe('the unsaved notice once nothing is unsaved', () => {
  /** An edit, the way out with "save", and the write refused: the notice is shown. */
  async function refused(open: 0 | 1 = 0) {
    const context = await setup();
    const { storage, session, ids } = context;

    if (open === 1) {
      session.select(ids[1]!);
      await nextTask();
    }

    edit(session, 'Edited');
    const fail = vi.spyOn(storage, 'writeText').mockRejectedValue(new Error('disk full'));

    session.leave();
    session.answerLeave('save');
    await nextTask();
    expect(sessionState(session).notice).toEqual({ kind: 'unsaved' });

    return { ...context, repair: () => fail.mockRestore() };
  }

  it('a save by the button takes it down, a later edit does not bring it back', async () => {
    const { session, repair } = await refused();

    repair();

    await session.unsavedWork.save();

    expect(sessionState(session).notice).toBeNull();
    edit(session, 'Again');
    expect(sessionState(session).notice).toBeNull();
  });

  it('a save that is refused again leaves it', async () => {
    const { session } = await refused();

    await session.unsavedWork.save();

    expect(sessionState(session).notice).toEqual({ kind: 'unsaved' });
  });

  it('only the stamp of project.json refused: an undo leaves it, the changes are not written', async () => {
    const { storage, session } = await setup();

    edit(session, 'Edited');
    storage.failOn('writeText', {
      match: (path) => path.endsWith('/project.json'),
      times: Infinity,
    });
    session.leave();
    session.answerLeave('save');
    await nextTask();

    opened(session).store.getState().undo();

    expect(opened(session).persistence.status).toBe('error');
    expect(sessionState(session).notice).toEqual({ kind: 'unsaved' });
  });

  it('the edit undone down to what is written takes it down, with no write', async () => {
    const { storage, session } = await refused();
    const before = storage.log.length;

    opened(session).store.getState().undo();

    expect(sessionState(session).notice).toBeNull();
    expect(storage.log.length).toBe(before);
  });

  it('autosave switched on takes it down once the changes are written', async () => {
    const { session, onLeave, repair } = await refused();

    repair();
    session.setCallbacks({ isAutosaveOn: () => true, onLeave });

    await opened(session).persistence.flush();

    expect(sessionState(session).notice).toBeNull();
  });

  it('the second schema opened is followed too', async () => {
    const { session, ids, repair } = await refused(1);

    expect(opened(session).schemaId).toBe(ids[1]);
    repair();

    await opened(session).persistence.save();

    expect(sessionState(session).notice).toBeNull();
  });

  it('another notice that took its place stays', async () => {
    const { session, repair } = await refused();

    session.report({ kind: 'settings' });
    repair();

    await session.unsavedWork.save();

    expect(opened(session).persistence.hasUnsavedChanges()).toBe(false);
    expect(sessionState(session).notice).toEqual({ kind: 'settings' });
  });
});
