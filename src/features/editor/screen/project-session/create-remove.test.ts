import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import { nextTask } from '@/storage/testing/tasks';
import { ProjectOpError } from '@/features/editor/screen/errors';
import { sessionState } from '@/features/editor/screen/test-support';
import {
  holdSchemaFile,
  setup,
  opened,
  edit,
} from '@/features/editor/screen/testing/opened-project';
import { warmDeletionCode } from '@/features/editor/screen/testing/warm-deletion';

beforeAll(warmDeletionCode);

afterEach(() => vi.restoreAllMocks());

describe('create, rename, remove', () => {
  it('create: saves the open schema, lists the new one and opens it', async () => {
    const { session, onDisk } = await setup();

    session.create('Gamma');
    await nextTask();

    expect(sessionState(session).project.manifest.schemas.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
    ]);
    expect(opened(session).store.getState().schema.name).toBe('Gamma');
    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('create that fails: a create notice, the old schema stays open, the close guard can read the error', async () => {
    const { storage, session } = await setup();
    const first = opened(session);

    expect(session.unsavedWork.operationError()).toBeNull();
    storage.failOn('writeText', { match: () => true, times: Infinity });

    session.create('Gamma');
    await nextTask();

    expect(opened(session)).toBe(first);
    expect(sessionState(session).notice?.kind).toBe('create');
    expect(session.unsavedWork.operationError()).toBeInstanceOf(ProjectOpError);
  });

  it('rename: the manifest and the schema file hold the new name; the open schema stays', async () => {
    const { session, ids, onDisk } = await setup();
    const first = opened(session);

    session.rename(ids[0]!, 'Gamma');
    await nextTask();

    expect(opened(session)).toBe(first);
    expect(await onDisk()).toEqual([
      { id: ids[0], entry: 'Gamma', inFile: 'Gamma' },
      { id: ids[1], entry: 'Beta', inFile: 'Beta' },
    ]);
  });

  it('rename that fails: a rename notice and a new error for every failure', async () => {
    const { storage, session, ids } = await setup();

    vi.spyOn(storage, 'readText').mockRejectedValue(new Error('disk gone'));
    session.rename(ids[0]!, 'Gamma');
    await nextTask();
    const first = session.unsavedWork.operationError();

    expect(sessionState(session).notice?.kind).toBe('rename');
    expect(first).toBeInstanceOf(ProjectOpError);

    session.rename(ids[0]!, 'Delta');
    await nextTask();
    const second = session.unsavedWork.operationError();

    expect(second).toBeInstanceOf(ProjectOpError);
    expect(second).not.toBe(first);
  });

  it('remove of the open schema opens the next one', async () => {
    const { session, ids } = await setup();

    session.remove(ids[0]!);
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[1]);
    expect(sessionState(session).project.manifest.schemas.map((entry) => entry.id)).toEqual([
      ids[1],
    ]);
  });

  it('remove of the last open schema opens the previous one', async () => {
    const { session, ids } = await setup();

    session.select(ids[1]!);
    await nextTask();
    session.remove(ids[1]!);
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[0]);
  });

  it('remove of the open middle schema of three opens the next one, not the previous', async () => {
    const { session, ids } = await setup({ schemas: ['Alpha', 'Beta', 'Gamma'] });

    session.select(ids[1]!);
    await nextTask();
    session.remove(ids[1]!);
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[2]);
  });

  it('remove of the open last schema of three opens the previous one', async () => {
    const { session, ids } = await setup({ schemas: ['Alpha', 'Beta', 'Gamma'] });

    session.select(ids[2]!);
    await nextTask();
    session.remove(ids[2]!);
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[1]);
  });

  it('remove of the only schema leaves nothing open', async () => {
    const { session, ids } = await setup({ schemas: ['Alpha'] });
    const dispose = vi.spyOn(opened(session).persistence, 'dispose');

    session.remove(ids[0]!);
    await nextTask();

    expect(sessionState(session).session).toBeNull();
    expect(sessionState(session).project.manifest.schemas).toEqual([]);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('remove of another schema keeps the open one', async () => {
    const { session, ids } = await setup();
    const first = opened(session);

    session.remove(ids[1]!);
    await nextTask();

    expect(opened(session)).toBe(first);
    expect(sessionState(session).project.manifest.schemas.map((entry) => entry.id)).toEqual([
      ids[0],
    ]);
  });

  it('remove that fails: a delete notice, the schema is still listed and open', async () => {
    const { storage, session, ids } = await setup();
    const first = opened(session);

    storage.failOn('writeText', { match: () => true, times: Infinity });
    session.remove(ids[0]!);
    await nextTask();

    expect(opened(session)).toBe(first);
    expect(sessionState(session).notice?.kind).toBe('delete');
    expect(sessionState(session).project.manifest.schemas).toHaveLength(2);
  });
});

describe('the result of create, rename and remove', () => {
  it('ok: each resolves { ok: true } once the work is done and the state shows it', async () => {
    const { session, ids } = await setup();

    expect(await session.create('Gamma')).toEqual({ ok: true });
    expect(sessionState(session).project.manifest.schemas.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
    ]);
    expect(await session.rename(ids[0]!, 'Delta')).toEqual({ ok: true });
    expect(sessionState(session).project.manifest.schemas[0]?.name).toBe('Delta');
    expect(await session.remove(ids[1]!)).toEqual({ ok: true });
    expect(sessionState(session).project.manifest.schemas.map((entry) => entry.name)).toEqual([
      'Delta',
      'Gamma',
    ]);
    expect(sessionState(session).notice).toBeNull();
    expect(session.unsavedWork.operationError()).toBeNull();
  });

  it('create that fails: resolves the error, and the notice and the close-guard error stay', async () => {
    const { storage, session } = await setup();

    storage.failOn('writeText', { match: () => true, times: Infinity });

    const result = await session.create('Gamma');

    expect(result.ok).toBe(false);

    if (result.ok) {
      return;
    }

    expect(result.error).not.toBeNull();
    expect(sessionState(session).notice).toEqual({ kind: 'create', error: result.error });
    expect(session.unsavedWork.operationError()).toBeInstanceOf(ProjectOpError);
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('rename that fails: resolves the error, and the notice and the close-guard error stay', async () => {
    const { storage, session, ids } = await setup();

    vi.spyOn(storage, 'readText').mockRejectedValue(new Error('disk gone'));

    const result = await session.rename(ids[0]!, 'Gamma');

    expect(result.ok).toBe(false);

    if (result.ok) {
      return;
    }

    expect(result.error).not.toBeNull();
    expect(sessionState(session).notice).toEqual({ kind: 'rename', error: result.error });
    expect(session.unsavedWork.operationError()).toBeInstanceOf(ProjectOpError);
  });

  it('remove that fails: resolves the error, the schema is still listed', async () => {
    const { storage, session, ids } = await setup();

    storage.failOn('writeText', { match: () => true, times: Infinity });

    const result = await session.remove(ids[1]!);

    expect(result.ok).toBe(false);
    expect(sessionState(session).notice?.kind).toBe('delete');
    expect(sessionState(session).project.manifest.schemas).toHaveLength(2);
  });

  it('a failure is followed by a success on the same session: the retry resolves ok and clears the notice', async () => {
    const { storage, session } = await setup();

    storage.failOn('writeText', { match: () => true, times: 1 });
    expect((await session.create('Gamma')).ok).toBe(false);
    expect(sessionState(session).project.manifest.schemas).toHaveLength(2);

    expect(await session.create('Gamma')).toEqual({ ok: true });
    expect(sessionState(session).project.manifest.schemas.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
    ]);
    expect(sessionState(session).notice).toBeNull();
  });

  it('while another operation runs a creation is refused, a name and a deletion wait', async () => {
    const { storage, session, ids } = await setup();
    const file = holdSchemaFile(storage);
    const running = session.rename(ids[0]!, 'Gamma');

    await file.reached;
    const writesBefore = storage.log.filter((call) => call.op === 'writeText').length;

    expect(await session.create('Delta')).toEqual({ ok: false, error: null });
    const renamed = session.rename(ids[1]!, 'Other');
    const removed = session.remove(ids[1]!);

    await nextTask();
    expect(storage.log.filter((call) => call.op === 'writeText').length).toBe(writesBefore);

    file.release();
    expect(await running).toEqual({ ok: true });
    expect(await renamed).toEqual({ ok: true });
    expect(await removed).toEqual({ ok: true });
    expect(sessionState(session).project.manifest.schemas.map((entry) => entry.name)).toEqual([
      'Gamma',
    ]);
    expect(sessionState(session).notice).toBeNull();
  });

  it('create twice in one tick: the first is done, the second is not done and is not an error', async () => {
    const { session } = await setup();
    const [first, second] = await Promise.all([session.create('Gamma'), session.create('Gamma')]);

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: false, error: null });
    expect(sessionState(session).project.manifest.schemas).toHaveLength(3);
  });

  describe('with the question before the open schema is left', () => {
    it('create waits for the answer: "cancel" is not done, nothing is created or marked failed', async () => {
      const { session } = await setup();

      edit(session, 'Edited');
      const pending = session.create('Gamma');

      await nextTask();
      expect(sessionState(session).leaveQuestion).not.toBeNull();

      session.answerLeave('cancel');

      expect(await pending).toEqual({ ok: false, error: null });
      expect(sessionState(session).project.manifest.schemas).toHaveLength(2);
      expect(sessionState(session).notice).toBeNull();
      expect(session.unsavedWork.operationError()).toBeNull();
    });

    it('create waits for the answer: "save" resolves ok after the schema is made', async () => {
      const { session } = await setup();

      edit(session, 'Edited');
      const pending = session.create('Gamma');

      await nextTask();

      session.answerLeave('save');

      expect(await pending).toEqual({ ok: true });
      expect(sessionState(session).project.manifest.schemas).toHaveLength(3);
    });

    it('create after "save": a failed write is resolved as the error of the create', async () => {
      const { storage, session } = await setup();

      edit(session, 'Edited');
      const pending = session.create('Gamma');

      await nextTask();
      storage.failOn('writeText', {
        match: (path) => path.endsWith('/project.json'),
        times: Infinity,
      });

      session.answerLeave('discard');
      const result = await pending;

      expect(result.ok).toBe(false);
      expect(sessionState(session).notice?.kind).toBe('create');
      expect(session.unsavedWork.operationError()).toBeInstanceOf(ProjectOpError);
    });

    it('a quiet save that fails asks, and the answer settles the promise (not before)', async () => {
      const { storage, session } = await setup({ autosave: true });

      edit(session, 'Edited');
      storage.failOn('writeText', { match: () => true, times: Infinity });
      let isDone = false;
      const pending = session.create('Gamma').then((result) => {
        isDone = true;

        return result;
      });

      await nextTask();
      expect(sessionState(session).leaveQuestion).not.toBeNull();
      expect(isDone).toBe(false);

      session.answerLeave('cancel');

      expect(await pending).toEqual({ ok: false, error: null });
      expect(sessionState(session).project.manifest.schemas).toHaveLength(2);
    });
  });
});

describe('an edit of the open schema while a new one is created', () => {
  const pointerEvent = (type: string, buttons: number) =>
    document.dispatchEvent(new MouseEvent(type, { bubbles: true, buttons }));
  const press = () => pointerEvent('mousedown', 1);
  const lift = () => pointerEvent('mouseup', 0);
  const move = (buttons = 1) => pointerEvent('pointermove', buttons);
  const addNode = (session: ProjectSession) =>
    opened(session)
      .store.getState()
      .dispatch({
        type: 'addNode',
        args: { id: 'n1', type: 'cache', name: 'n1', position: { x: 0, y: 0 } },
      });
  const names = async (onDisk: () => Promise<{ entry: string }[]>) =>
    (await onDisk()).map((entry) => entry.entry);

  afterEach(() => {
    vi.useRealTimers();
    document.dispatchEvent(new Event('pointercancel'));
  });

  it('the schema changed: the new one is created and listed, the open one stays', async () => {
    const { storage, session, onDisk } = await setup();
    const first = opened(session);
    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    await file.reached;
    addNode(session);
    file.release();

    expect(await creating).toEqual({ ok: true });
    expect(opened(session)).toBe(first);
    expect(first.persistence.hasUnsavedChanges()).toBe(true);
    expect(await names(onDisk)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('nothing changed: the new one opens, the storage is asked for the same writes only', async () => {
    const { storage, session } = await setup({ autosave: true });
    const before = storage.log.length;

    expect(await session.create('Gamma')).toEqual({ ok: true });
    await nextTask();

    expect(opened(session).store.getState().schema.name).toBe('Gamma');
    const writes = storage.log.slice(before).filter((call) => call.op === 'writeText');

    expect(writes.map((call) => call.path.split('/').pop())).toEqual([
      'gamma.json',
      'project.json',
    ]);
  });

  it('only the contracts changed: the open one stays', async () => {
    const { storage, session, onDisk } = await setup();
    const first = opened(session);

    await first.contracts.enter();
    const { dispatch } = first.store.getState();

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
    const schemaRevision = first.store.getState().schemaRevision;
    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    session.answerLeave('discard');
    await file.reached;
    dispatch({
      type: 'setContractValue',
      edgeId: 'e1',
      contractId: 'c1',
      path: ['title'],
      value: 'Renamed',
    });
    // The name of a contract is in the contracts document only
    expect(first.store.getState().schemaRevision).toBe(schemaRevision);
    file.release();

    expect(await creating).toEqual({ ok: true });
    expect(opened(session)).toBe(first);
    expect(await names(onDisk)).toContain('Gamma');
  });

  it('"Don\'t save" and no edit after it: the new one opens, one question', async () => {
    const { session, ids } = await setup();

    edit(session, 'Edited');
    const creating = session.create('Gamma');

    expect(sessionState(session).leaveQuestion).not.toBeNull();
    session.answerLeave('discard');

    expect(await creating).toEqual({ ok: true });
    expect(opened(session).schemaId).not.toBe(ids[0]);
    expect(sessionState(session).leaveQuestion).toBeNull();
  });

  it('a drag longer than the limit is waited for; what it moved in keeps the schema open', async () => {
    const { session, ids } = await setup();

    vi.useFakeTimers();
    press();
    const creating = session.create('Gamma');

    move();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sessionState(session).isBusy).toBe(true);

    addNode(session);
    lift();
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionState(session).isBusy).toBe(false);
    expect(await creating).toEqual({ ok: true });
    expect(opened(session).schemaId).toBe(ids[0]);
  });

  it('a second button neither ends the wait nor brings the limit back', async () => {
    const { session, ids } = await setup();

    vi.useFakeTimers();
    press();
    const creating = session.create('Gamma');

    move();
    pointerEvent('mousedown', 3);
    pointerEvent('mouseup', 1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sessionState(session).isBusy).toBe(true);
    expect(opened(session).schemaId).toBe(ids[0]);

    lift();
    await vi.advanceTimersByTimeAsync(0);
    expect(await creating).toEqual({ ok: true });
    expect(opened(session).schemaId).not.toBe(ids[0]);
  });

  it.each([
    ['a move without buttons', () => move(0)],
    [
      'the release of the next press',
      () => {
        press();

        return lift();
      },
    ],
  ])('the release got lost after a drag: %s ends the wait', async (_, end) => {
    const { session } = await setup();

    vi.useFakeTimers();
    press();
    const renaming = session.rename(opened(session).schemaId, 'Gamma');

    move();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sessionState(session).isBusy).toBe(true);

    end();
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionState(session).isBusy).toBe(false);
    expect(await renaming).toEqual({ ok: true });
  });
});
