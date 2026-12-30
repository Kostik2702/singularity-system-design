import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import { nextTask } from '@/storage/testing/tasks';
import { ProjectOpError } from '@/features/editor/screen/errors';
import { sessionState, holdManifestWrite } from '@/features/editor/screen/test-support';
import {
  holdSchemaFile,
  setup,
  opened,
  edit,
} from '@/features/editor/screen/testing/opened-project';

afterEach(() => vi.restoreAllMocks());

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

  it('select of the schema that is open while create runs: after the create it is opened again', async () => {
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

  it('during a remove the way out waits for its end, and the latest one counts', async () => {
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
