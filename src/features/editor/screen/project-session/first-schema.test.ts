import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTask } from '@/storage/testing/tasks';
import { sessionState, holdManifestWrite } from '@/features/editor/screen/test-support';
import { setup, opened, edit } from '@/features/editor/screen/testing/opened-project';

afterEach(() => vi.restoreAllMocks());

describe('the first schema is still being read', () => {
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

describe('the first schema is held by a name field or a question', () => {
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
