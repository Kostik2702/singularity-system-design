import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTask } from '@/storage/testing/tasks';
import { sessionState } from '@/features/editor/screen/test-support';
import {
  holdSchemaFile,
  setup,
  opened,
  edit,
} from '@/features/editor/screen/testing/opened-project';

afterEach(() => vi.restoreAllMocks());

describe('state and subscription', () => {
  it('before start: loading while the project has schemas, nothing open', async () => {
    const { session } = await setup({ started: false });

    expect(sessionState(session)).toMatchObject({
      isLoading: true,
      session: null,
      isBusy: false,
      notice: null,
    });
  });

  it('start opens the first schema and ends loading', async () => {
    const { session, ids } = await setup();

    expect(sessionState(session).isLoading).toBe(false);
    expect(opened(session).schemaId).toBe(ids[0]);
  });

  it('a project without schemas: not loading, start opens nothing and tells nobody', async () => {
    const { session } = await setup({ schemas: [], started: false });
    const listener = vi.fn();

    session.subscribe(listener);
    expect(sessionState(session).isLoading).toBe(false);

    session.start();
    await nextTask();

    expect(sessionState(session).session).toBeNull();
    expect(listener).not.toHaveBeenCalled();
  });

  it('the snapshot keeps its identity until something changes, then it is a new object', async () => {
    const { session } = await setup();
    const before = sessionState(session);

    expect(session.getSnapshot()).toBe(before);

    session.report({ kind: 'settings' });

    const after = sessionState(session);

    expect(after).not.toBe(before);
    expect(after.notice).toEqual({ kind: 'settings' });
    expect(after.session).toBe(before.session);
  });

  it('a listener hears every change, and not after it unsubscribed', async () => {
    const { session } = await setup();
    const listener = vi.fn();
    const unsubscribe = session.subscribe(listener);

    session.report({ kind: 'settings' });
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    session.report(null);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('report with the notice already shown is no change', async () => {
    const { session } = await setup();
    const listener = vi.fn();

    session.subscribe(listener);
    session.report(null);
    expect(listener).not.toHaveBeenCalled();
  });

  it('a schema that cannot be read: a load notice, not loading, nothing open', async () => {
    const { storage, session } = await setup({ started: false });

    storage.failOn('readText', { match: (path) => path.includes('/schemas/') });

    session.start();
    await nextTask();

    expect(sessionState(session)).toMatchObject({ isLoading: false, session: null });
    expect(sessionState(session).notice).toMatchObject({ kind: 'load', name: 'Alpha' });
  });
});

describe('select', () => {
  it('saves the open schema, opens the other one under a new key and disposes the old persistence', async () => {
    const { session, ids, onDisk } = await setup();
    const first = opened(session);
    const dispose = vi.spyOn(first.persistence, 'dispose');

    edit(session, 'Edited');
    expect(first.persistence.hasUnsavedChanges()).toBe(true);

    session.select(ids[1]!);
    session.answerLeave('save');
    await nextTask();

    const second = opened(session);

    expect(second.schemaId).toBe(ids[1]);
    expect(second.key).not.toBe(first.key);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(sessionState(session).isBusy).toBe(false);
    // The rename went around the manifest: the entry keeps the name of `project.json`
    expect((await onDisk())[0]).toMatchObject({ id: ids[0], inFile: 'Alpha' });
  });

  it('the open schema again: nothing happens', async () => {
    const { session, ids } = await setup();
    const before = sessionState(session);

    session.select(ids[0]!);
    await nextTask();
    expect(opened(session)).toBe(before.session);
    expect(sessionState(session)).toMatchObject({
      isBusy: false,
      notice: null,
      project: before.project,
    });
  });

  it('a save that fails keeps the schema open, with the unsaved notice', async () => {
    const { storage, session, ids } = await setup();
    const first = opened(session);

    edit(session, 'Edited');
    storage.failOn('writeText', { match: () => true, times: Infinity });

    session.select(ids[1]!);
    session.answerLeave('save');
    await nextTask();

    expect(opened(session)).toBe(first);
    expect(sessionState(session).leaveQuestion).toBeNull();
    expect(sessionState(session).notice).toEqual({ kind: 'unsaved' });
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('a switch that cannot read the other schema keeps the open one and reports the load', async () => {
    const { storage, session, ids } = await setup();
    const first = opened(session);

    storage.failOn('readText', { match: (path) => path.includes('/schemas/') });

    session.select(ids[1]!);
    await nextTask();

    expect(opened(session)).toBe(first);
    expect(sessionState(session).notice).toMatchObject({ kind: 'load', name: 'Beta' });
  });
});

describe('the exclusive operation', () => {
  it('while one runs the state is busy, its notice is cleared, a creation is ignored, the rest waits', async () => {
    const { storage, session, ids, onLeave } = await setup();

    session.report({ kind: 'settings' });
    edit(session, 'Edited');
    const file = holdSchemaFile(storage);

    session.select(ids[1]!);
    session.answerLeave('save'); // Saves the open schema first: held on the disk
    await file.reached;
    expect(sessionState(session)).toMatchObject({ isBusy: true, notice: null });

    session.leave();
    session.create('Gamma');
    session.rename(ids[1]!, 'Renamed');
    file.release();
    await nextTask();

    expect(sessionState(session).isBusy).toBe(false);
    expect(sessionState(session).project.manifest.schemas.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Renamed',
    ]);
    expect(opened(session).schemaId).toBe(ids[1]);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('a new command is taken again after the operation has ended, also after a failed one', async () => {
    const { storage, session, ids } = await setup();

    vi.spyOn(storage, 'readText').mockRejectedValueOnce(new Error('disk gone'));
    session.rename(ids[0]!, 'Gamma');
    await nextTask();
    expect(sessionState(session).notice?.kind).toBe('rename');

    session.rename(ids[0]!, 'Delta');
    await nextTask();

    expect(sessionState(session).project.manifest.schemas[0]?.name).toBe('Delta');
  });

  it('busy is set also when the notice was already empty: the second command meanwhile is ignored', async () => {
    const { storage, session, ids, onDisk } = await setup();

    expect(sessionState(session).notice).toBeNull();
    edit(session, 'Edited');
    const file = holdSchemaFile(storage);

    session.select(ids[1]!);
    session.answerLeave('save'); // Saves the open schema first: held on the disk
    await file.reached;
    expect(sessionState(session).isBusy).toBe(true);
    session.create('Gamma');
    file.release();
    await nextTask();
    await session.unsavedWork.flush();

    expect(opened(session).schemaId).toBe(ids[1]);
    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha', 'Beta']);
  });

  it('create twice in one tick makes one schema', async () => {
    const { session, onDisk } = await setup();

    session.create('Gamma');
    session.create('Gamma');
    await nextTask();
    await session.unsavedWork.flush();

    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('control: create, wait, create again makes two, the second is not ignored once the first ended', async () => {
    const { session, onDisk } = await setup();

    session.create('Gamma');
    await session.unsavedWork.flush();
    session.create('Delta');
    await session.unsavedWork.flush();

    expect((await onDisk()).map((entry) => entry.entry)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Delta',
    ]);
  });
});
