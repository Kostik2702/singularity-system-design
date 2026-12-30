import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import { openProject } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { nextTask } from '@/storage/testing/tasks';
import { sessionState, holdManifestWrite } from '@/features/editor/screen/test-support';
import {
  holdSchemaFile,
  setup,
  opened,
  edit,
} from '@/features/editor/screen/testing/opened-project';
import { somethingBegun } from '@/features/editor/screen/project-session';

afterEach(() => vi.restoreAllMocks());

describe('leave', () => {
  it('saves the unsaved schema, then calls onLeave once', async () => {
    const { session, onLeave, onDisk } = await setup();

    opened(session)
      .store.getState()
      .dispatch({
        type: 'addNode',
        args: { id: 'n1', type: 'cache', name: 'Final', position: { x: 0, y: 0 } },
      });

    session.leave();
    session.answerLeave('save');
    await nextTask();

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(opened(session).persistence.hasUnsavedChanges()).toBe(false);
    expect((await onDisk()).length).toBe(2);
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('nothing unsaved: leaves without a write', async () => {
    const { storage, session, onLeave } = await setup();
    const writes = () => storage.log.filter((call) => call.op === 'writeText').length;
    const before = writes();

    session.leave();
    await nextTask();
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(writes()).toBe(before);
  });

  it('a save that fails: stays, no onLeave, the unsaved notice', async () => {
    const { storage, session, onLeave } = await setup();

    edit(session, 'Edited');
    storage.failOn('writeText', { match: () => true, times: Infinity });

    session.leave();
    session.answerLeave('save');
    await nextTask();

    expect(onLeave).not.toHaveBeenCalled();
    expect(sessionState(session).notice).toEqual({ kind: 'unsaved' });
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('calls the onLeave given last by setCallbacks', async () => {
    const { session, onLeave } = await setup();
    const later = vi.fn();

    session.setCallbacks({ isAutosaveOn: () => false, onLeave: later });
    session.leave();
    await nextTask();
    expect(later).toHaveBeenCalledTimes(1);
    expect(onLeave).not.toHaveBeenCalled();
  });
});

describe('getAutosave', () => {
  it('is read at the moment of the decision, also what setCallbacks gave after the session was opened', async () => {
    const { session } = await setup();
    const { persistence } = opened(session);

    edit(session, 'Edited');
    await persistence.flush();
    expect(persistence.hasUnsavedChanges()).toBe(true); // Autosave is off

    session.setCallbacks({ isAutosaveOn: () => true, onLeave: vi.fn() });
    await persistence.flush();

    expect(persistence.hasUnsavedChanges()).toBe(false);
  });
});

describe('dispose', () => {
  it('writes what is unsaved, without waiting for it, and the close guard waits for that write', async () => {
    const { storage, session, requestClose } = await setup({ autosave: true });
    const { persistence } = opened(session);

    edit(session, 'Edited');
    const file = holdSchemaFile(storage);

    session.dispose();
    await file.reached;
    const close = requestClose();

    await nextTask();
    expect(close.settled()).toBe(false);

    file.release();
    await close.result;
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
  });

  it('an edit made while the final write runs is written too', async () => {
    const { storage, session, requestClose } = await setup({ autosave: true });
    const { persistence } = opened(session);

    edit(session, 'One');
    const manifest = holdManifestWrite(storage);

    void persistence.save(); // The schema file is written, the manifest is held
    await manifest.reached;
    edit(session, 'Two');

    session.dispose();
    const close = requestClose();

    await nextTask();
    expect(close.settled()).toBe(false);

    manifest.release();
    await close.result;
    expect(persistence.hasUnsavedChanges()).toBe(false);
  });

  it('a failed final write is logged and never rejects', async () => {
    const { storage, session, requestClose } = await setup({ autosave: true });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    edit(session, 'Edited');
    storage.failOn('writeText', { match: () => true, times: Infinity });

    session.dispose();
    await requestClose().result;
    await nextTask();

    expect(error).toHaveBeenCalledWith('The final save of the schema failed', expect.any(Error));
    expect(session.unsavedWork.lastError()).not.toBeNull();
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(true);
  });

  it('nothing open: nothing to close', async () => {
    const { session } = await setup({ schemas: [], started: false });

    expect(() => session.dispose()).not.toThrow();
  });
});

describe('unsavedWork', () => {
  it('rename: the close waits for the manifest write, and the rename on disk is whole', async () => {
    const { storage, session, ids, requestClose, onDisk } = await setup();
    const manifest = holdManifestWrite(storage);

    session.rename(ids[0]!, 'Gamma');
    await manifest.reached; // The schema file is written, the manifest is not
    const close = requestClose();

    await nextTask();
    expect(close.settled()).toBe(false);

    manifest.release();
    await close.result;

    expect(await onDisk()).toEqual([
      { id: ids[0], entry: 'Gamma', inFile: 'Gamma' },
      { id: ids[1], entry: 'Beta', inFile: 'Beta' },
    ]);
  });

  it('create: a close that comes before the first write of the operation is queued still waits', async () => {
    const { storage, session, requestClose, onDisk } = await setup();
    // `create` first makes sure the open schema is saved: that wait is not a write in the queue yet
    const manifest = holdManifestWrite(storage);

    session.create('Gamma');
    const close = requestClose();

    await manifest.reached;
    await nextTask();
    expect(close.settled()).toBe(false);

    manifest.release();
    await close.result;
    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('a close waits for the write of the open session that was queued while the operation ran', async () => {
    const { storage, session, requestClose } = await setup();
    const replaced = opened(session);
    const manifest = holdManifestWrite(storage);

    session.create('Gamma'); // The new schema file is written, the manifest is held
    await manifest.reached;
    const close = requestClose(); // The queue holds the creation only

    edit(session, 'Late');
    void replaced.persistence.save(); // Queued behind the creation, after the close was asked
    const file = holdSchemaFile(storage);

    manifest.release();
    await file.reached; // The creation is done, the edited session stays, its write is on the disk
    await nextTask();
    expect(opened(session)).toBe(replaced);
    expect(close.settled()).toBe(false);

    file.release();
    await close.result;
    expect(close.settled()).toBe(true);
    expect(replaced.persistence.hasUnsavedChanges()).toBe(false);
  });

  it('a close during a select waits for the write of the replaced schema that was queued while the other one loads', async () => {
    const { storage, session, ids, requestClose } = await setup();
    const replaced = opened(session);
    const read = storage.hold('readText', (path) => path.includes('/schemas/'));

    session.select(ids[1]!); // Nothing unsaved: the switch goes straight to loading Beta, which is held
    await read.reached;
    const close = requestClose(); // The queue is empty now

    edit(session, 'Late');
    const file = holdSchemaFile(storage);

    void replaced.persistence.save(); // Queued after the close was asked, not awaited by the switch
    read.release();
    await file.reached;
    await nextTask();
    expect(opened(session)).toBe(replaced); // It is replaced only after that write
    expect(close.settled()).toBe(false);

    file.release();
    await close.result;
    expect(close.settled()).toBe(true);
    expect(opened(session)).not.toBe(replaced);
    expect(replaced.persistence.hasUnsavedChanges()).toBe(false);
  });

  it('a close during a switch waits for the schema that is open by the end of it', async () => {
    const { storage, session, ids, requestClose } = await setup();

    edit(session, 'Edited');
    const file = holdSchemaFile(storage);

    session.select(ids[1]!);
    session.answerLeave('save'); // The save of the open schema is held
    await file.reached;
    const close = requestClose();

    await nextTask();
    expect(close.settled()).toBe(false);

    file.release();
    await close.result;
    expect(close.settled()).toBe(true);
    expect(opened(session).schemaId).toBe(ids[1]);
  });

  it('a failed operation does not hold the close back; its notice stays', async () => {
    const { storage, session, ids, requestClose } = await setup();

    vi.spyOn(storage, 'readText').mockRejectedValue(new Error('disk gone'));
    session.rename(ids[0]!, 'Gamma');
    const close = requestClose();

    await close.result;

    expect(close.settled()).toBe(true);
    expect(sessionState(session).notice?.kind).toBe('rename');
  });

  it('nothing is running and nothing is unsaved: the wait is over at once', async () => {
    const { session, requestClose } = await setup();
    const close = requestClose();

    await nextTask();
    expect(close.settled()).toBe(true);
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
    expect(session.unsavedWork.lastError()).toBeNull();
  });

  it('reads the current session: unsaved changes, a failed write, and the save that writes with autosave off', async () => {
    const { storage, session } = await setup();

    edit(session, 'Edited');
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(true);

    storage.failOn('writeText', { match: () => true, times: Infinity });
    await session.unsavedWork.save();
    expect(session.unsavedWork.lastError()).not.toBeNull();
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(true);

    storage.clearFailures();
    await session.unsavedWork.save();
    expect(session.unsavedWork.lastError()).toBeNull();
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
  });

  it('with no schema open: nothing unsaved, no error, flush and save settle', async () => {
    const { session } = await setup({ schemas: [], started: false });

    expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
    expect(session.unsavedWork.lastError()).toBeNull();
    await session.unsavedWork.flush();
    await session.unsavedWork.save();
  });

  it('is one object for the whole life of the session', async () => {
    const { session, ids } = await setup();
    const work = session.unsavedWork;

    session.select(ids[1]!);
    await nextTask();
    expect(session.unsavedWork).toBe(work);
  });
});

// A late bend drag, a key or an undo after the way out is decided would part the document from the disk while the
// screen is still mounted.
describe('the freeze after the way out is decided', () => {
  const nameOf = (session: ProjectSession) => opened(session).store.getState().schema.name;
  const addNode = (session: ProjectSession, id: string) =>
    opened(session)
      .store.getState()
      .dispatch({
        type: 'addNode',
        args: { id, type: 'cache', name: id, position: { x: 0, y: 0 } },
      });
  const nodeIds = (session: ProjectSession) =>
    opened(session)
      .store.getState()
      .schema.nodes.map((node) => node.id);

  it('an edit before the freeze is taken, one after it is dropped: ok is reported, the document and the dirty flag stay', async () => {
    const { session } = await setup();
    const store = opened(session).store;

    expect(edit(session, 'Before')).toEqual({ ok: true });
    session.unsavedWork.freeze();
    expect(edit(session, 'After')).toEqual({ ok: true });
    expect(nameOf(session)).toBe('Before');
    expect(store.getState().canUndo).toBe(true);
  });

  it('undo and redo are dropped too', async () => {
    const { session } = await setup();
    const store = opened(session).store;

    edit(session, 'One');
    store.getState().undo();
    expect(store.getState().canRedo).toBe(true);
    session.unsavedWork.freeze();
    store.getState().redo();
    expect(nameOf(session)).not.toBe('One');
    edit(session, 'Two');
    store.getState().undo();
    expect(store.getState().canRedo).toBe(true);
  });

  // The window did not close after all: the screen lives on and takes edits again.
  it('unfreeze: edits, undo and redo change the document again, and the dirty flag follows', async () => {
    const { session } = await setup();
    const store = opened(session).store;

    session.unsavedWork.freeze();
    edit(session, 'While frozen');
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);

    session.unsavedWork.unfreeze();

    expect(edit(session, 'After')).toEqual({ ok: true });
    expect(nameOf(session)).toBe('After');
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(true);
    store.getState().undo();
    expect(store.getState().canRedo).toBe(true);
    store.getState().redo();
    expect(nameOf(session)).toBe('After');
  });

  it('unfreeze: a schema opened after it takes edits as well', async () => {
    const { session, ids } = await setup();

    session.unsavedWork.freeze();
    session.unsavedWork.unfreeze();
    session.select(ids[1]!);
    await nextTask();
    edit(session, 'Second');
    expect(nameOf(session)).toBe('Second');
  });

  it('a schema opened after the freeze is frozen as well', async () => {
    const { session, ids } = await setup();

    session.unsavedWork.freeze();
    session.select(ids[1]!);
    await nextTask();
    const before = nameOf(session);

    edit(session, 'After');
    expect(nameOf(session)).toBe(before);
  });

  it('the write of what came before the freeze still goes: flush and save work', async () => {
    const { session, ids, nodesOnDisk } = await setup();

    addNode(session, 'before');
    session.unsavedWork.freeze();
    addNode(session, 'after');
    await session.unsavedWork.save();
    expect(await nodesOnDisk(ids[0]!)).toEqual(['before']);
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
  });

  describe('leave', () => {
    it('freezes after the save and before onLeave: a command sent from onLeave is dropped', async () => {
      const { session, onLeave } = await setup();

      edit(session, 'Saved');
      onLeave.mockImplementation(() => edit(session, 'Late'));
      session.leave();
      session.answerLeave('save');
      await nextTask();
      expect(onLeave).toHaveBeenCalledTimes(1);
      expect(nameOf(session)).toBe('Saved');
      expect(session.unsavedWork.hasUnsavedChanges()).toBe(false);
    });

    it('a command sent while the save runs is taken (it came before the decision) and is written', async () => {
      const { storage, session, ids, onLeave, nodesOnDisk } = await setup();

      addNode(session, 'first');
      const held = holdSchemaFile(storage);

      session.leave();
      session.answerLeave('save');
      await held.reached;
      addNode(session, 'during');
      held.release();
      await nextTask();
      expect(onLeave).toHaveBeenCalledTimes(1);
      expect(nodeIds(session)).toEqual(['first', 'during']);
      expect(await nodesOnDisk(ids[0]!)).toEqual(['first', 'during']);
    });

    it('a save that fails: not frozen, the screen goes on taking edits', async () => {
      const { storage, session, onLeave } = await setup();

      edit(session, 'Edited');
      storage.failOn('writeText', { match: () => true, times: Infinity });
      session.leave();
      session.answerLeave('save');
      await nextTask();
      expect(onLeave).not.toHaveBeenCalled();
      edit(session, 'Still editing');
      expect(nameOf(session)).toBe('Still editing');
    });

    it('a leave called off by what was begun after it does not freeze', async () => {
      const { session, ids } = await setup();

      session.select(ids[1]!);
      session.leave();
      somethingBegun();
      await nextTask();
      edit(session, 'After');
      expect(nameOf(session)).toBe('After');
    });
  });
});

describe('a way out and a save under way', () => {
  const nameOf = (session: ProjectSession) => opened(session).store.getState().schema.name;
  const addNode = (session: ProjectSession, id: string) =>
    opened(session)
      .store.getState()
      .dispatch({
        type: 'addNode',
        args: { id, type: 'cache', name: id, position: { x: 0, y: 0 } },
      });
  /** `half` stands for the flag the writer raises when only one of the two files of a linked step is written. */
  const holdSave = (storage: ScriptedStorage, session: ProjectSession) => {
    const held = holdSchemaFile(storage);

    void opened(session).persistence.save();

    return held;
  };

  const half = (session: ProjectSession) =>
    opened(session).store.setState({ hasHalfSavedLink: true });

  it('leave waits for the save, asks nothing and starts no second write', async () => {
    const { session, storage, onLeave } = await setup();

    edit(session, 'Saved');
    const held = holdSave(storage, session);

    session.leave();
    await nextTask();
    expect(sessionState(session)).toMatchObject({ leaveQuestion: null, isBusy: true });
    expect(onLeave).not.toHaveBeenCalled();
    held.release();
    await nextTask();
    expect(sessionState(session).leaveQuestion).toBeNull();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('while the way out waits Delete takes nothing off the sheet; after "Cancel" it does', async () => {
    const { session, storage } = await setup();

    addNode(session, 'kept');
    const held = holdSave(storage, session);

    session.leave();
    const nodes = () =>
      opened(session)
        .store.getState()
        .schema.nodes.map((node) => node.id);

    opened(session)
      .store.getState()
      .dispatch({ type: 'removeNodes', ids: ['kept'] });
    expect(nodes()).toEqual(['kept']);
    held.fail();
    await nextTask();
    session.answerLeave('cancel');
    opened(session)
      .store.getState()
      .dispatch({ type: 'removeNodes', ids: ['kept'] });
    expect(nodes()).toEqual([]);
  });

  it('the awaited save fails: one question, with its reason', async () => {
    const { session, storage, onLeave } = await setup();

    edit(session, 'Saved');
    const held = holdSave(storage, session);

    session.leave();
    held.fail();
    await nextTask();
    expect(sessionState(session).leaveQuestion?.error).toBeInstanceOf(Error);
    expect(sessionState(session).isBusy).toBe(false);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('autosave switched off during a save that looks clean: waited for, then asked, no write of its own', async () => {
    const { session, storage, onLeave } = await setup();
    let autosave = true;

    session.setCallbacks({ isAutosaveOn: () => autosave, onLeave });
    edit(session, 'Written');
    const held = holdSchemaFile(storage);

    void opened(session).persistence.flush();
    opened(session).store.getState().undo();
    autosave = false;
    session.leave();
    await nextTask();
    expect(sessionState(session).leaveQuestion).toBeNull();
    held.release();
    await nextTask();
    expect(sessionState(session).leaveQuestion).toEqual({ name: 'Alpha', error: null });
    expect(
      storage.log.filter((call) => call.op === 'writeText' && call.path.includes('/schemas/')),
    ).toHaveLength(3);
    expect(nameOf(session)).toBe('Alpha');
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('"Don\'t save" waits for a save begun under the question, and leaves after it', async () => {
    const { session, storage, onLeave } = await setup();

    edit(session, 'Saved');
    session.leave();
    const held = holdSave(storage, session);

    session.answerLeave('discard');
    await nextTask();
    expect(onLeave).not.toHaveBeenCalled();
    expect(sessionState(session)).toMatchObject({ leaveQuestion: null, isBusy: true });
    held.release();
    await nextTask();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('"Don\'t save" over a save that leaves half: no way out, the question again without the button', async () => {
    const { session, storage, onLeave } = await setup();

    edit(session, 'Saved');
    session.leave();
    const held = holdSave(storage, session);

    session.answerLeave('discard');
    half(session);
    held.fail();
    await nextTask();
    expect(onLeave).not.toHaveBeenCalled();
    expect(sessionState(session).leaveQuestion).toMatchObject({
      name: 'Alpha',
      hasHalfSavedLink: true,
    });
    expect(sessionState(session).leaveQuestion?.error).toBeInstanceOf(Error);
  });

  it('the open question follows the end of a save begun under it', async () => {
    const { session, storage } = await setup();

    edit(session, 'Saved');
    session.leave();
    const held = holdSave(storage, session);

    half(session);
    held.fail();
    await nextTask();
    expect(sessionState(session).leaveQuestion?.hasHalfSavedLink).toBe(true);
    expect(sessionState(session).leaveQuestion?.error).toBeInstanceOf(Error);
    void opened(session).persistence.save();
    await nextTask();
    expect(sessionState(session).leaveQuestion).toEqual({ name: 'Alpha', error: null });
  });

  it('after "Don\'t save" nothing is written while the other schema opens; a failed opening lifts that', async () => {
    const { session, storage, ids, nodesOnDisk } = await setup({ autosave: true });

    storage.failOn('writeText', { match: (path) => path.includes('/schemas/'), times: Infinity });
    addNode(session, 'mine');
    session.select(ids[1]!);
    await nextTask();
    expect(sessionState(session).leaveQuestion).not.toBeNull();
    storage.clearFailures();
    const read = storage.hold('readText', (path) => path.includes('/schemas/'));

    session.answerLeave('discard');
    await read.reached;
    void opened(session).persistence.save();
    await nextTask();
    expect(await nodesOnDisk(ids[0]!)).toEqual([]);
    read.fail();
    await nextTask();
    expect(opened(session).schemaId).toBe(ids[0]);
    expect(session.unsavedWork.hasUnsavedChanges()).toBe(true);
    await opened(session).persistence.save();
    expect(await nodesOnDisk(ids[0]!)).toEqual(['mine']);
  });
});

describe('dispose: a project opened in the same task waits for the whole final save', () => {
  /** `openProject` called now, and whether it has settled. */
  const reopen = (storage: ScriptedStorage, dir: string) => {
    let isDone = false;
    const result = openProject(storage, dir).then((value) => {
      isDone = true;

      return value;
    });

    return { result, settled: () => isDone };
  };

  it.each(['lands', 'fails'] as const)(
    'the contracts, written after the schema, are waited for: their write %s',
    async (outcome) => {
      const { session, storage } = await setup({ autosave: true });
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const dir = sessionState(session).project.dir;

      await opened(session).contracts.enter();
      const { dispatch } = opened(session).store.getState();

      for (const id of ['a', 'b']) {
        dispatch({
          type: 'addNode',
          args: { id, type: 'cache', name: id, position: { x: 0, y: 0 } },
        });
      }

      dispatch({ type: 'addEdge', args: { id: 'e1', type: 'http', from: 'a', to: 'b' } });
      dispatch({
        type: 'addContract',
        edgeId: 'e1',
        contract: { id: 'c1', form: 'http', method: 'GET', path: '/x' } as never,
      });
      const schema = holdSchemaFile(storage);
      const contracts = storage.hold('writeText', (path) => path.endsWith('.contracts.json'));

      session.dispose();
      const open = reopen(storage, dir);

      await schema.reached;
      schema.release();
      await contracts.reached;
      await nextTask();
      expect(open.settled()).toBe(false);

      if (outcome === 'lands') {
        contracts.release();
      } else {
        contracts.fail();
      }

      await expect(open.result).resolves.toMatchObject({ ok: true });
      const isWritten = await storage.exists(storage.join(dir, 'schemas', 'alpha.contracts.json'));

      expect(isWritten).toBe(outcome === 'lands');
      expect(error).toHaveBeenCalledTimes(outcome === 'lands' ? 0 : 1);
    },
  );

  it('the repeat for an edit made while an earlier write ran is waited for', async () => {
    const { session, storage, ids, nodesOnDisk } = await setup({ autosave: true });
    const dir = sessionState(session).project.dir;

    edit(session, 'One');
    const manifest = holdManifestWrite(storage);

    void opened(session).persistence.save();
    await manifest.reached;
    opened(session)
      .store.getState()
      .dispatch({
        type: 'addNode',
        args: { id: 'two', type: 'cache', name: 'two', position: { x: 0, y: 0 } },
      });
    const repeat = holdSchemaFile(storage);

    session.dispose();
    const open = reopen(storage, dir);

    manifest.release();
    await repeat.reached;
    await nextTask();
    expect(open.settled()).toBe(false);

    repeat.release();
    await expect(open.result).resolves.toMatchObject({ ok: true });
    expect(await nodesOnDisk(ids[0]!)).toEqual(['two']);
  });
});
