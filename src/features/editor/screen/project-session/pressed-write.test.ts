import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTask } from '@/storage/testing/tasks';
import { ProjectOpError } from '@/features/editor/screen/errors';
import { sessionState } from '@/features/editor/screen/test-support';
import { holdSchemaFile, setup, opened } from '@/features/editor/screen/testing/opened-project';

afterEach(() => vi.restoreAllMocks());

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

  it('the delayed release of an earlier click does not release a newer press', async () => {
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

  it('a press that was never released and is long past: a create or rename by key does not wait for it', async () => {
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

  it('a close request waits for the hold of the pointer and for the way out postponed behind it', async () => {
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
