// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from './project-session';
import { sessionState, holdManifestWrite } from './test-support';

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

/** Schemas Xray (open), Alpha, Beta. */
async function setup({ autosave = true } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;

  for (const name of ['Xray', 'Alpha', 'Beta']) {
    const next = await createSchema({ adapter: storage, project }, name);

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
  }

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  session.start();
  await settle();
  const first = session.getSnapshot().session!;
  const [, secondId, thirdId] = project.manifest.schemas.map((entry) => entry.id) as [
    string,
    string,
    string,
  ];

  return { storage, session, first, onLeave, secondId, thirdId };
}

function names(session: ProjectSession) {
  return sessionState(session).project.manifest.schemas.map((entry) => entry.name);
}

function openName(session: ProjectSession) {
  return sessionState(session).project.manifest.schemas.find(
    (entry) => entry.id === sessionState(session).session?.schemaId,
  )?.name;
}

const done = { ok: true };

describe('what is begun over the open schema keeps it after a creation (SSD-905)', () => {
  it('held to the end: the new schema waits in the list', async () => {
    const { storage, session, first } = await setup();
    const write = holdManifestWrite(storage);
    const creating = session.create('Zulu');

    session.holdOpen!();
    write.release();

    expect(await creating).toEqual(done);
    expect(sessionState(session).session).toBe(first);
    expect(names(session)).toContain('Zulu');
  });

  it('let go before the end: the new schema opens', async () => {
    const { storage, session } = await setup();
    const write = holdManifestWrite(storage);
    const creating = session.create('Zulu');

    session.holdOpen!()();
    write.release();
    await creating;

    expect(openName(session)).toBe('Zulu');
  });

  it('no question was asked for it: it stays, unsaved, also once let go', async () => {
    const { storage, session, first } = await setup({ autosave: false });

    first.store.getState().dispatch({ type: 'renameSchema', name: 'edited' });
    const write = holdManifestWrite(storage);

    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1 }));
    const creating = session.create('Zulu');
    const letGo = session.holdOpen!();

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, buttons: 0 }));
    await write.reached;
    letGo();
    write.release();

    expect(await creating).toEqual(done);
    expect(sessionState(session).leaveQuestion).toBeNull();
    expect(sessionState(session).session).toBe(first);
    expect(first.persistence.hasUnsavedChanges()).toBe(true);
  });

  it('the sheet is closed from the release to the end all the same (G-17)', async () => {
    const { storage, session } = await setup();
    const write = holdManifestWrite(storage);

    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1 }));
    void session.create('Zulu');
    session.holdOpen!();
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, buttons: 0 }));
    await settle();

    expect(sessionState(session)).toMatchObject({ isBusy: true, isUnlocked: false });
    write.release();
    await settle();
  });

  it('a type is still taken and goes to the schema that stays (FR-10)', async () => {
    const { storage, session, first } = await setup();
    const write = holdManifestWrite(storage);
    const creating = session.create('Zulu');

    session.holdOpen!();
    expect(session.addLater!({ type: 'queue' })).toBe(true);
    write.release();
    await creating;

    expect(session.takeLater!(first.key)).toEqual([{ type: 'queue' }]);
  });

  it('a newer holder and a way out tell the earlier ones (G-18, G-33)', async () => {
    const { storage, session } = await setup();
    const newer = vi.fn();
    const write = holdManifestWrite(storage);

    void session.create('Zulu');
    session.holdOpen!(newer);
    expect(newer).not.toHaveBeenCalled();
    session.holdOpen!();
    expect(newer).toHaveBeenCalledTimes(1);
    session.leave();
    expect(newer).toHaveBeenCalledTimes(2);
    write.release();
    await settle();
  });
});

describe('what is confirmed during a creation runs after it (SSD-905)', () => {
  it('each once, in order, the way out last; the open schema stays till then', async () => {
    const { storage, session, first, onLeave, secondId, thirdId } = await setup();
    const write = holdManifestWrite(storage);
    const creating = session.create('Zulu');
    const renaming = session.rename(secondId, 'New');
    const removing = session.remove(thirdId);

    session.leave();
    write.release();

    expect(await creating).toEqual(done);
    expect(sessionState(session).session).toBe(first);
    expect(await renaming).toEqual(done);
    expect(onLeave).not.toHaveBeenCalled();
    expect(await removing).toEqual(done);
    await settle();
    expect(names(session)).toEqual(['Xray', 'New', 'Zulu']);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('what is confirmed while a confirmed one runs takes its turn, and a creation is refused', async () => {
    const { storage, session, onLeave, secondId, thirdId } = await setup();
    const write = holdManifestWrite(storage);
    const creating = session.create('Zulu');
    const removing = session.remove(thirdId);
    const second = holdManifestWrite(storage);

    write.release();
    await creating;
    await second.reached;

    const renaming = session.rename(secondId, 'New');

    session.leave();
    expect(await session.create('Yankee')).toEqual({ ok: false, error: null });
    second.release();

    expect(await removing).toEqual(done);
    expect(await renaming).toEqual(done);
    await settle();
    expect(names(session)).toEqual(['Xray', 'New', 'Zulu']);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('the tick between the creation and the first of them is not taken by a new press', async () => {
    const { storage, session, onLeave, secondId, thirdId } = await setup();
    const write = holdManifestWrite(storage);
    const creating = session.create('Zulu');
    const removing = session.remove(thirdId);

    // A kept type makes the tick in which the screen is free
    session.addLater!({ type: 'queue' });
    const asked: Promise<unknown>[] = [];
    const stop = session.subscribe(() => {
      if (sessionState(session).isBusy) {
        return;
      }

      stop();
      asked.push(session.rename(secondId, 'New'), session.create('Yankee'));
      session.leave();
    });

    write.release();
    await creating;

    expect(await removing).toEqual(done);
    expect(await asked[0]).toEqual(done);
    expect(await asked[1]).toEqual({ ok: false, error: null });
    await settle();
    expect(names(session)).toEqual(['Xray', 'New', 'Zulu']);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('a failed creation: they still run, its message stays, the way out does not', async () => {
    const { storage, session, onLeave, secondId } = await setup();

    storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/'),
      times: 1,
      error: new Error('full'),
    });
    const read = storage.hold('readText', (path) => path.endsWith('/project.json'));
    const creating = session.create('Zulu');
    const renaming = session.rename(secondId, 'New');

    session.leave();
    read.release();

    expect((await creating).ok).toBe(false);
    expect(await renaming).toEqual(done);
    await settle();
    expect(names(session)).toEqual(['Xray', 'New', 'Beta']);
    expect(sessionState(session).notice?.kind).toBe('create');
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('a failed one: the next still runs, the way out does not', async () => {
    const { storage, session, onLeave, secondId, thirdId } = await setup();
    const write = holdManifestWrite(storage);
    const creating = session.create('Zulu');
    const renaming = session.rename(secondId, 'New');
    const removing = session.remove(thirdId);

    session.leave();
    await write.reached;
    storage.failOn('writeText', {
      match: (path) => path.endsWith('/project.json'),
      times: 1,
      error: new Error('full'),
    });
    write.release();
    await creating;

    expect((await renaming).ok).toBe(false);
    expect((await removing).ok).toBe(true);
    await settle();
    expect(sessionState(session).notice?.kind).toBe('rename');
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('a deletion confirmed twice is done once, without a message (G-24)', async () => {
    const { storage, session, thirdId } = await setup();
    const write = holdManifestWrite(storage);
    const creating = session.create('Zulu');
    const once = session.remove(thirdId);
    const twice = session.remove(thirdId);

    write.release();
    await creating;

    expect(await once).toEqual(done);
    expect(await twice).toEqual(done);
    // The same answer to a question that stood open until now
    expect(await session.remove(thirdId)).toEqual(done);
    expect(sessionState(session).notice).toBeNull();
  });

  it('a screen that is gone starts none of them (G-31)', async () => {
    const { storage, session, secondId, thirdId } = await setup();
    const write = holdManifestWrite(storage);
    const creating = session.create('Zulu');
    const renaming = session.rename(secondId, 'New');
    const removing = session.remove(thirdId);

    session.dispose();
    write.release();
    await creating;
    await settle();

    expect(await renaming).toEqual({ ok: false, error: null });
    expect(await removing).toEqual({ ok: false, error: null });
    expect(names(session)).toEqual(['Xray', 'Alpha', 'Beta', 'Zulu']);
  });

  it('the close of the window waits for all of them', async () => {
    const { storage, session, secondId, thirdId } = await setup();
    const write = holdManifestWrite(storage);

    void session.create('Zulu');
    void session.rename(secondId, 'New');
    void session.remove(thirdId);
    const flushed = session.unsavedWork.flush().then(() => names(session));

    write.release();

    expect(await flushed).toEqual(['Xray', 'New', 'Zulu']);
  });
});
