import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema, openProject } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { makeOldDate } from '@/storage/testing/clock';
import { nextTask } from '@/storage/testing/tasks';
import { ProjectOpError } from './errors';
import { createProjectSession, somethingBegun } from './project-session';
import { sessionState, holdManifestWrite } from './test-support';

afterEach(() => vi.restoreAllMocks());

function holdSchemaFile(storage: ScriptedStorage) {
  return storage.hold('writeText', (path) => path.includes('/schemas/'));
}

async function setup({ autosave = false, schemas = ['Alpha', 'Beta'], started = true } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;
  const ids: string[] = [];

  for (const name of schemas) {
    const next = await createSchema({ adapter: storage, project }, name, { now: makeOldDate });

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
    ids.push(next.value.schema.id);
  }

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  if (started) {
    session.start();
    await nextTask();
  }

  const onDisk = async () => {
    const opened = await openProject(storage, project.dir);

    if (!opened.ok) {
      throw new Error('reopen');
    }

    const files: { id: string; entry: string; inFile: string }[] = [];

    for (const entry of opened.value.manifest.schemas) {
      const loaded = await loadSchema(storage, opened.value, entry.id);

      if (!loaded.ok) {
        throw new Error('reload');
      }

      files.push({ id: entry.id, entry: entry.name, inFile: loaded.value.name });
    }

    return files;
  };

  const nodesOnDisk = async (id: string) => {
    const opened = await openProject(storage, project.dir);

    if (!opened.ok) {
      throw new Error('reopen');
    }

    const loaded = await loadSchema(storage, opened.value, id);

    if (!loaded.ok) {
      throw new Error('reload');
    }

    return loaded.value.nodes.map((node) => node.id);
  };

  /** What the close guard of the window does first: waits for `flush` of the registered work. */
  const requestClose = (target: ProjectSession = session) => {
    let isDone = false;
    const result = target.unsavedWork.flush().then(() => {
      isDone = true;
    });

    return { result, settled: () => isDone };
  };

  return { storage, session, ids, onLeave, onDisk, nodesOnDisk, requestClose };
}

function opened(session: ProjectSession) {
  const current = sessionState(session).session;

  if (current === null) {
    throw new Error('no open schema');
  }

  return current;
}

function edit(session: ProjectSession, name: string) {
  return opened(session).store.getState().dispatch({ type: 'renameSchema', name });
}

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
  it('while one runs the state is busy, its notice is cleared, a creation is ignored, the rest waits (SSD-949, G-5)', async () => {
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

// A name field that loses focus starts a write; the click that took the focus (the way out, another schema) comes while
// it runs and must not be lost.
describe('a way out asked while a name is being written', () => {
  const names = (session: ProjectSession) =>
    sessionState(session).project.manifest.schemas.map((entry) => entry.name);

  it('select after create: the schema is made first, then the other one is opened', async () => {
    const { storage, session, ids, onDisk } = await setup();
    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    await file.reached;

    session.select(ids[1]!);
    await nextTask();
    expect(opened(session).schemaId).toBe(ids[0]);

    file.release();
    expect(await creating).toEqual({ ok: true });
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[1]);
    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('select of the schema that is open while create runs: after the create it is opened again (Q1)', async () => {
    const { storage, session, ids, onDisk } = await setup();
    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    await file.reached;

    session.select(ids[0]!); // The open one: the create is about to replace it
    file.release();
    expect(await creating).toEqual({ ok: true });
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[0]);
    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('control: select of the open schema while a rename runs changes nothing, the session stays', async () => {
    const { storage, session, ids } = await setup();
    const first = opened(session);
    const file = holdSchemaFile(storage);
    const renaming = session.rename(ids[0]!, 'Gamma');

    await file.reached;

    session.select(ids[0]!);
    file.release();
    await renaming;
    await nextTask();

    expect(opened(session)).toBe(first);
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('leave after create: onLeave comes once, only after the schema is made', async () => {
    const { storage, session, onLeave, onDisk } = await setup();
    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    await file.reached;

    session.leave();
    await nextTask();
    expect(onLeave).not.toHaveBeenCalled();

    file.release();
    await creating;
    await nextTask();

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('a click during the save of the schema that create leaves is postponed as well', async () => {
    const { storage, session, onLeave } = await setup({ autosave: true });

    edit(session, 'Edited');
    const file = holdSchemaFile(storage); // The quiet save of the open schema, before the creation
    const creating = session.create('Gamma');

    await file.reached;

    session.leave();
    file.release();
    await creating;
    await nextTask();

    expect(names(session)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('after rename: select and leave go once the new name is written', async () => {
    const { storage, session, ids, onLeave, onDisk } = await setup();
    const file = holdSchemaFile(storage);
    const renaming = session.rename(ids[0]!, 'Gamma');

    await file.reached;

    session.select(ids[1]!);
    file.release();
    expect(await renaming).toEqual({ ok: true });
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[1]);
    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Gamma', 'Beta']);

    const again = holdSchemaFile(storage);
    const second = session.rename(ids[1]!, 'Delta');

    await again.reached;
    session.leave();
    expect(onLeave).not.toHaveBeenCalled();
    again.release();
    await second;
    await nextTask();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('a create that fails: the way out is dropped, the error stays, the screen stays editable', async () => {
    const { storage, session, ids, onLeave } = await setup();
    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    await file.reached;

    session.select(ids[1]!);
    session.leave();
    file.fail();
    const result = await creating;

    await nextTask();

    expect(result.ok).toBe(false);
    expect(onLeave).not.toHaveBeenCalled();
    expect(opened(session).schemaId).toBe(ids[0]);
    expect(sessionState(session).notice?.kind).toBe('create');
    expect(session.unsavedWork.operationError()).toBeInstanceOf(ProjectOpError);
    expect(sessionState(session).isBusy).toBe(false);
    edit(session, 'Still editing');
    expect(opened(session).store.getState().schema.name).toBe('Still editing');
  });

  it('a rename that fails: select is dropped, the notice of the failure is not cleared by it', async () => {
    const { storage, session, ids } = await setup();
    const file = holdSchemaFile(storage);
    const renaming = session.rename(ids[1]!, 'Gamma');

    await file.reached;

    session.select(ids[1]!);
    file.fail();
    await renaming;
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[0]);
    expect(sessionState(session).notice?.kind).toBe('rename');
  });

  it('a create that is refused after "Save" could not save: no way out afterwards', async () => {
    const { storage, session, ids, onLeave } = await setup();

    edit(session, 'Edited');
    const creating = session.create('Gamma');

    await nextTask();
    expect(sessionState(session).leaveQuestion).not.toBeNull();
    const file = holdSchemaFile(storage);

    session.answerLeave('save');
    await file.reached;

    session.select(ids[1]!);
    file.fail();
    await creating;
    await nextTask();

    expect(sessionState(session).notice?.kind).toBe('unsaved');
    expect(sessionState(session).leaveQuestion).toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
    expect(opened(session).schemaId).toBe(ids[0]);
  });

  it('several clicks during one write: the last one wins and runs once', async () => {
    const { storage, session, ids, onLeave } = await setup({ schemas: ['Alpha', 'Beta', 'Gamma'] });
    const file = holdSchemaFile(storage);
    const creating = session.create('Delta');

    await file.reached;
    const logged = storage.log.length;

    session.select(ids[1]!);
    session.select(ids[2]!);
    session.select(ids[2]!);
    file.release();
    await creating;
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[2]);
    const readsOf = (id: string) => {
      const file =
        sessionState(session).project.manifest.schemas.find((entry) => entry.id === id)?.file ?? '';

      return storage.log
        .slice(logged)
        .filter((call) => call.op === 'readText' && call.path.endsWith(file)).length;
    };

    expect(readsOf(ids[2]!)).toBe(1);
    expect(readsOf(ids[1]!)).toBe(0);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('leave twice, or select and then leave: onLeave once, the select did not run', async () => {
    const { storage, session, ids, onLeave } = await setup();
    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    await file.reached;

    session.leave();
    session.select(ids[1]!);
    session.leave();
    file.release();
    await creating;
    await nextTask();

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(opened(session).schemaId).not.toBe(ids[1]);
  });

  it('the question about unsaved changes is asked as always when the postponed way out runs', async () => {
    const { storage, session, ids, onLeave } = await setup();
    const file = holdSchemaFile(storage);
    const renaming = session.rename(ids[1]!, 'Gamma');

    await file.reached;
    edit(session, 'Edited'); // Autosave is off: leaving the open schema now has to ask

    session.select(ids[1]!);
    file.release();
    await renaming;
    await nextTask();

    expect(sessionState(session).leaveQuestion).toMatchObject({ error: null });
    expect(opened(session).schemaId).toBe(ids[0]);
    session.answerLeave('save');
    await nextTask();
    expect(opened(session).schemaId).toBe(ids[1]);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('the window closes meanwhile: the postponed way out does not run', async () => {
    const { storage, session, ids, onLeave } = await setup();
    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    await file.reached;

    session.select(ids[1]!);
    session.unsavedWork.freeze();
    file.release();
    await creating;
    await nextTask();

    expect(onLeave).not.toHaveBeenCalled();
    expect(opened(session).schemaId).not.toBe(ids[1]);
  });

  it('during a remove the way out waits for its end, and the latest one counts (SSD-949, G-6)', async () => {
    const { storage, session, ids, onLeave } = await setup({ schemas: ['Alpha', 'Beta', 'Gamma'] });
    const file = holdManifestWrite(storage);
    const removing = session.remove(ids[2]!);

    await file.reached;

    session.leave();
    session.select(ids[1]!);
    file.release();
    await removing;
    await nextTask();

    expect(onLeave).not.toHaveBeenCalled();
    expect(opened(session).schemaId).toBe(ids[1]);
    expect(names(session)).toEqual(['Alpha', 'Beta']);
  });

  it('control: a write that has ended postpones nothing, a later way out runs at once', async () => {
    const { session, ids } = await setup();

    await session.create('Gamma');
    session.select(ids[1]!);
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[1]);
  });
});

// The write must not end before the release of the press, or the screen is rebuilt under the pointer and the browser
// sends no `click`.
describe('a write started by a pressed pointer', () => {
  const press = () => document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  const lift = () => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

  afterEach(() => {
    vi.useRealTimers();
    document.dispatchEvent(new Event('pointercancel'));
  });

  it('create waits for the release: the open schema stays, the click lands in the slot, then it runs', async () => {
    const { session, ids, onDisk } = await setup();

    press();
    const creating = session.create('Gamma');

    await nextTask();
    // The write is done, the pointer is still down: nothing changed on screen
    expect(sessionState(session)).toMatchObject({ isBusy: true });
    expect(opened(session).schemaId).toBe(ids[0]);

    lift();

    // The click comes in the same task as the release, after the microtasks that follow the mouseup
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }

    expect(sessionState(session)).toMatchObject({ isBusy: true });
    expect(opened(session).schemaId).toBe(ids[0]); // The screen under the pointer is still the same
    session.select(ids[1]!);
    expect(await creating).toEqual({ ok: true });
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[1]);
    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('leave: onLeave comes after the release and the write, not before', async () => {
    const { session, onLeave } = await setup();

    press();
    const creating = session.create('Gamma');

    await nextTask();
    session.leave();
    expect(onLeave).not.toHaveBeenCalled();

    lift();
    await creating;
    await nextTask();

    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(sessionState(session).project.manifest.schemas).toHaveLength(3);
  });

  it('rename waits for the release as well', async () => {
    const { session, ids } = await setup();

    press();
    const renaming = session.rename(ids[1]!, 'Gamma');

    await nextTask();
    expect(sessionState(session).isBusy).toBe(true);
    session.select(ids[1]!);
    lift();
    await renaming;
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[1]);
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('a write that failed before the release: the click that comes after it is dropped, the error stays', async () => {
    const { storage, session, ids, onLeave } = await setup();
    const file = holdSchemaFile(storage);

    press();
    const creating = session.create('Gamma');

    await file.reached;
    file.fail();
    await nextTask();
    expect(sessionState(session).isBusy).toBe(true); // The failure is told when the pointer is up

    session.leave();
    session.select(ids[1]!);
    lift();
    expect((await creating).ok).toBe(false);
    await nextTask();

    expect(onLeave).not.toHaveBeenCalled();
    expect(opened(session).schemaId).toBe(ids[0]);
    expect(sessionState(session).notice?.kind).toBe('create');
    expect(session.unsavedWork.operationError()).toBeInstanceOf(ProjectOpError);
  });

  it('a failure, then a retry that works: the dropped click does not come back', async () => {
    const { storage, session, ids } = await setup();
    const file = holdSchemaFile(storage);
    const failing = session.create('Gamma');

    await file.reached;
    session.select(ids[1]!);
    file.fail();
    await failing;
    await nextTask();

    expect(await session.create('Gamma')).toEqual({ ok: true });
    await nextTask();

    expect(opened(session).schemaId).not.toBe(ids[1]);
    expect(opened(session).schemaId).not.toBe(ids[0]);
    expect(sessionState(session).notice).toBeNull();
  });

  it('an operation that throws: busy ends, the postponed way out is dropped, the close does not hang', async () => {
    const { session, ids, requestClose } = await setup();
    let hasThrown = false;

    session.subscribe(() => {
      if (!hasThrown && sessionState(session).session?.schemaId !== ids[0]) {
        hasThrown = true;

        throw new Error('listener broke');
      }
    });

    const creating = session.create('Gamma');

    creating.catch(() => undefined);
    await nextTask();
    session.select(ids[1]!); // Too late: the create has ended; this one is taken at once
    await expect(creating).rejects.toThrow('listener broke');
    await nextTask();
    expect(sessionState(session).isBusy).toBe(false);

    const again = await requestClose().result.then(() => 'closed');

    expect(again).toBe('closed');
  });

  it('a slot filled during an operation that throws is dropped', async () => {
    const { storage, session, ids } = await setup();
    let hasThrown = false;

    session.subscribe(() => {
      if (!hasThrown && sessionState(session).session?.schemaId !== ids[0]) {
        hasThrown = true;

        throw new Error('listener broke');
      }
    });

    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    creating.catch(() => undefined);
    await file.reached;
    session.select(ids[1]!);
    file.release();
    await expect(creating).rejects.toThrow('listener broke');
    await nextTask();

    expect(sessionState(session).isBusy).toBe(false);
    expect(opened(session).schemaId).not.toBe(ids[1]);
  });

  it('the release never comes: the write ends after the limit and the click is lost as before, nothing hangs', async () => {
    const { session, ids } = await setup();

    vi.useFakeTimers();
    press();
    const creating = session.create('Gamma');

    await vi.advanceTimersByTimeAsync(900);
    expect(sessionState(session).isBusy).toBe(true);

    await vi.advanceTimersByTimeAsync(200);
    expect(await creating).toEqual({ ok: true });
    expect(sessionState(session).isBusy).toBe(false);

    // A press that was never lifted does not hold the next write
    const next = session.rename(ids[1]!, 'Delta');

    await vi.advanceTimersByTimeAsync(0);
    expect(await next).toEqual({ ok: true });
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('pointercancel releases at once, not at the limit', async () => {
    const { session } = await setup();

    vi.useFakeTimers();
    press();
    const creating = session.create('Gamma');

    await vi.advanceTimersByTimeAsync(100);
    expect(sessionState(session).isBusy).toBe(true);

    document.dispatchEvent(new Event('pointercancel'));
    await vi.advanceTimersByTimeAsync(0); // The limit (1000 ms) is far away: only the event can end it now
    expect(sessionState(session).isBusy).toBe(false);
    expect(await creating).toEqual({ ok: true });
  });

  it('the delayed release of an earlier click does not release a newer press (D4)', async () => {
    const { session, ids } = await setup();

    vi.useFakeTimers();
    lift(); // The release of an earlier click: its delayed release is still queued
    press(); // The new press comes before that timer ran
    const creating = session.create('Gamma');

    await vi.advanceTimersByTimeAsync(0); // The old timer fires now
    await vi.advanceTimersByTimeAsync(50);
    expect(sessionState(session).isBusy).toBe(true);
    expect(opened(session).schemaId).toBe(ids[0]); // Not replaced under the pressed button

    lift();
    await vi.advanceTimersByTimeAsync(0);
    expect(await creating).toEqual({ ok: true });
    expect(opened(session).schemaId).not.toBe(ids[0]);
    expect(sessionState(session).isBusy).toBe(false);
  });

  it('no pointer down (Enter, Tab): nothing is waited for', async () => {
    const { session } = await setup();
    const creating = session.create('Gamma');

    await nextTask();

    expect(sessionState(session).isBusy).toBe(false);
    expect(await creating).toEqual({ ok: true });
  });

  it('a press that was never released and is long past: a create or rename by key does not wait for it (F1)', async () => {
    const { session, ids } = await setup();

    press(); // For example, a context menu took the release
    await nextTask(); // The task of that press is over: a blur from now on is not caused by it

    const creating = session.create('Gamma');

    await nextTask();
    expect(sessionState(session).isBusy).toBe(false);
    expect(await creating).toEqual({ ok: true });

    const renaming = session.rename(ids[1]!, 'Delta');

    await nextTask();
    expect(sessionState(session).isBusy).toBe(false);
    expect(await renaming).toEqual({ ok: true });
  });

  it('a key pressed right after a real press (before the task of the press ends): create and rename by key do not wait (F1real)', async () => {
    const { session, ids } = await setup();

    press(); // The press is still fresh: its timer 0 has not run
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    const creating = session.create('Gamma');

    await nextTask();
    expect(sessionState(session).isBusy).toBe(false);
    expect(await creating).toEqual({ ok: true });

    press();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    const renaming = session.rename(ids[1]!, 'Delta');

    await nextTask();
    expect(sessionState(session).isBusy).toBe(false);
    expect(await renaming).toEqual({ ok: true });
  });

  it('the listeners of the pointer are added once for the document, however many sessions are made', async () => {
    await setup(); // The first session adds them (or an earlier test did)
    const added = vi.spyOn(document, 'addEventListener');

    await setup();
    await setup();
    await setup();

    const pointerTypes = added.mock.calls
      .map(([type]) => String(type))
      .filter((type) => /^(pointer|mouse|key)/.test(type));

    expect(pointerTypes).toEqual([]);
  });

  it('a close request waits for the hold of the pointer and for the way out postponed behind it (D3)', async () => {
    const { session, ids, requestClose } = await setup();

    press();
    // A rename: its own work is over at once, only the hold of the pointer keeps the operation going
    const renaming = session.rename(ids[1]!, 'Gamma');

    await nextTask();
    session.select(ids[1]!);
    const closing = requestClose();

    await nextTask();
    expect(closing.settled()).toBe(false); // The operation still holds the screen: the pointer is down

    lift();
    await renaming;
    await closing.result;

    expect(sessionState(session).isBusy).toBe(false);
    expect(opened(session).schemaId).toBe(ids[1]);
    session.unsavedWork.freeze();
  });

  it('a close request meets the postponed way out: it waits for that operation as well (order of the guard: flush, then freeze)', async () => {
    const { storage, session, ids, onLeave, requestClose } = await setup();
    const file = holdSchemaFile(storage);
    const creating = session.create('Gamma');

    await file.reached;
    session.select(ids[1]!);
    const closing = requestClose();

    file.release();
    await creating;
    await closing.result;

    // The flush ended after the postponed select was done, not while it was still running
    expect(sessionState(session).isBusy).toBe(false);
    expect(opened(session).schemaId).toBe(ids[1]);
    expect(onLeave).not.toHaveBeenCalled();
    session.unsavedWork.freeze();
  });
});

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

  it('while another operation runs a creation is refused, a name and a deletion wait (SSD-949, G-5)', async () => {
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

    it('a leave called off by what was begun after it does not freeze (SSD-949, FR-10)', async () => {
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

describe('the draft of the contracts view (SSD-552)', () => {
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

describe('a way out and a save under way (SSD-801)', () => {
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

describe('dispose: a project opened in the same task waits for the whole final save (SSD-805)', () => {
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

describe('the first schema is still being read (SSD-868)', () => {
  /** `start` with the read of the first schema parked; every later read passes. */
  async function loadingFirst() {
    const world = await setup({ started: false });
    const read = world.storage.hold('readText', (path) => path.includes('/schemas/'));

    world.session.start();
    await read.reached;
    world.storage.log.length = 0;
    /** The read ends and everything that follows from it has run. */
    const readEnds = async () => {
      read.release();
      await nextTask();
    };

    return { ...world, read, readEnds };
  }

  it('a schema chosen meanwhile stays open, with its edit and its history', async () => {
    const { session, ids, readEnds } = await loadingFirst();

    session.select(ids[1]!);
    await nextTask();
    const chosen = opened(session);

    expect(chosen.schemaId).toBe(ids[1]);
    edit(session, 'Edited');

    await readEnds();

    expect(sessionState(session).session).toBe(chosen);
    expect(sessionState(session).isLoading).toBe(false);
    expect(chosen.store.getState().schema.name).toBe('Edited');
    chosen.store.getState().undo();
    expect(chosen.store.getState().schema.name).toBe('Beta');
  });

  it('waits for the running creation; when it fails the first one opens and the notice stays', async () => {
    const { storage, session, ids, readEnds } = await loadingFirst();
    const manifest = holdManifestWrite(storage);
    const creating = session.create('Gamma');

    await manifest.reached;

    await readEnds();
    expect(sessionState(session)).toMatchObject({ session: null, isLoading: true, isBusy: true });

    manifest.fail();
    await creating;
    await nextTask();
    expect(sessionState(session).session?.schemaId).toBe(ids[0]);
    expect(sessionState(session).isLoading).toBe(false);
    expect(sessionState(session).notice).toMatchObject({ kind: 'create' });
  });

  it('a click on the first one starts no second read', async () => {
    const { storage, session, ids, readEnds } = await loadingFirst();

    session.select(ids[0]!);
    await nextTask();
    expect(sessionState(session).session).toBeNull();

    await readEnds();

    expect(opened(session).schemaId).toBe(ids[0]);
    expect(storage.log.filter((call) => call.op === 'readText')).toEqual([]);
  });

  it('deleted meanwhile: its neighbour opens, and the late read changes and reports nothing', async () => {
    const { session, ids, readEnds } = await loadingFirst();

    await session.remove(ids[0]!);
    expect(sessionState(session).session?.schemaId).toBe(ids[1]);
    const neighbour = opened(session);

    await readEnds();

    expect(sessionState(session).session).toBe(neighbour);
    expect(sessionState(session)).toMatchObject({ isLoading: false, notice: null });
  });

  it('its failed read is not reported over a schema opened meanwhile', async () => {
    const { session, ids, read } = await loadingFirst();

    session.select(ids[1]!);
    await nextTask();

    read.fail();
    await nextTask();

    expect(opened(session).schemaId).toBe(ids[1]);
    expect(sessionState(session).notice).toBeNull();
  });
});

describe('an edit of the open schema while a new one is created (SSD-876)', () => {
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

describe('the first schema is held by a name field or a question (SSD-870)', () => {
  const press = () => document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  const lift = () => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

  afterEach(() => {
    document.dispatchEvent(new Event('pointercancel'));
  });

  /** `start` with the read of the first schema parked and one holder taken. */
  async function held() {
    const world = await setup({ started: false });
    const read = world.storage.hold('readText', (path) => path.includes('/schemas/'));

    world.session.start();
    await read.reached;
    const release = world.session.holdFirst();

    world.storage.log.length = 0;
    const readEnds = async () => {
      read.release();
      await nextTask();
    };

    return { ...world, read, release, readEnds };
  }

  it('the read one waits and opens at the release, without a second read', async () => {
    const { storage, session, ids, release, readEnds } = await held();

    await readEnds();
    expect(sessionState(session)).toMatchObject({ session: null, isLoading: true, isBusy: false });

    release();
    await nextTask();
    expect(opened(session).schemaId).toBe(ids[0]);
    expect(sessionState(session).isLoading).toBe(false);
    expect(storage.log.filter((call) => call.op === 'readText')).toEqual([]);
  });

  it('two holders: it waits for the last one; letting go twice counts once', async () => {
    const { session, ids, release, readEnds } = await held();
    const second = session.holdFirst();

    await readEnds();

    release();
    release();
    await nextTask();
    expect(sessionState(session).session).toBeNull();

    second();
    await nextTask();
    expect(opened(session).schemaId).toBe(ids[0]);
  });

  it('a failed read is told at once, and the release reads nothing again', async () => {
    const { storage, session, read, release } = await held();

    read.fail();
    await nextTask();
    expect(sessionState(session)).toMatchObject({ session: null, isLoading: false });
    expect(sessionState(session).notice).toMatchObject({ kind: 'load', name: 'Alpha' });

    release();
    await nextTask();
    expect(sessionState(session).session).toBeNull();
    // The one read of the failed open asks whose the folder is
    const reads = storage.log.filter((call) => call.op === 'readText');

    expect(reads.map((call) => call.path)).toEqual([expect.stringMatching(/\/project\.json$/)]);
  });

  it('the way out and the close of the window do not wait; after it nothing opens', async () => {
    const { storage, session, onLeave, requestClose, release, readEnds } = await held();
    const closing = requestClose();

    await nextTask();
    expect(closing.settled()).toBe(true);
    session.leave();
    await nextTask();
    expect(onLeave).toHaveBeenCalledTimes(1);

    release();
    await readEnds();

    expect(sessionState(session).session).toBeNull();
    expect(storage.log.filter((call) => call.op !== 'readText')).toEqual([]);
  });

  it('let go by a press of the pointer: not under it, only after the release', async () => {
    const { session, ids, release, readEnds } = await held();

    await readEnds();

    press();
    release();

    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }

    await nextTask();
    expect(sessionState(session).session).toBeNull();

    lift();
    await nextTask();
    expect(opened(session).schemaId).toBe(ids[0]);
  });

  it('taken again before that press is over (the click on "+"): it waits for the new holder', async () => {
    const { session, ids, release, readEnds } = await held();

    await readEnds();
    press();
    release();
    const second = session.holdFirst();

    lift();
    await nextTask();
    expect(sessionState(session).session).toBeNull();

    second();
    await nextTask();
    expect(opened(session).schemaId).toBe(ids[0]);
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
