// SSD-876 (tester), through the session: how long a creation or a renaming waits for the release of the button. S-3,
// S-16 and S-17 of the ticket. The clock is not real: 5 s is far over the limit of a press without a move (1 s).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { guardOf } from './move';
import { edited } from './stage';
import { P1, SCHEMA_X, busy, listed, mouse, openName, place, shift } from './create-edit';
import type { Stage } from './create-edit';

function pass(ms: number) {
  return vi.advanceTimersByTimeAsync(ms);
}

/** A move of the last press of a test must not reach the next one. */
afterEach(() => {
  mouse.cancel();
  vi.useRealTimers();
});

async function pressed(act: (stage: Stage) => Promise<unknown>) {
  const stage = await edited();

  vi.useFakeTimers();
  mouse.press();
  const done = act(stage);

  await pass(20);
  mouse.move();

  return { stage, done };
}

function create(stage: Stage) {
  return stage.session.create('new');
}

async function waits(stage: Stage) {
  await pass(5000);
  expect(busy(stage)).toBe(true);
  expect(openName(stage)).toBe('x');
}

async function ended(stage: Stage, done: Promise<unknown>) {
  await pass(50);
  expect(busy(stage)).toBe(false);
  expect(await done).toEqual({ ok: true });
  expect(openName(stage)).toBe('new');
}

describe('S-3 the release is lost after a move', () => {
  it.each([
    ['a move without a button', () => mouse.move(0)],
    ['the next press and its release', () => (mouse.press(), mouse.release())],
    ['pointercancel', () => mouse.cancel()],
  ])('%s ends the wait', async (_, event) => {
    const { stage, done } = await pressed(create);

    await waits(stage);
    event();
    await ended(stage, done);

    // the gesture leaves nothing behind: a renaming by Enter does not wait at all
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const renaming = stage.session.rename(SCHEMA_X.id, 'renamed');

    await pass(0);
    expect(busy(stage)).toBe(false);
    expect(await renaming).toEqual({ ok: true });
  });
});

describe('S-16 another button and another press while it waits', () => {
  it('the right one is pressed, the mouse stands still; both are released', async () => {
    const { stage, done } = await pressed(create);

    mouse.more(3);
    await waits(stage);
    mouse.less(1);
    await waits(stage);
    mouse.release();
    await ended(stage, done);
  });
  it('the right one is pressed and released, the left one is still down', async () => {
    const { stage, done } = await pressed(create);

    mouse.more(3);
    mouse.less(1);
    await waits(stage);
    mouse.release();
    await ended(stage, done);
  });
  it('the left one is released first, the right one is still down', async () => {
    const { stage, done } = await pressed(create);

    mouse.more(3);
    mouse.less(2);
    await waits(stage);
    mouse.release();
    await ended(stage, done);
  });
  it('the release is lost and a new press came: Z does not open under it', async () => {
    const { stage, done } = await pressed(create);

    mouse.press();
    await waits(stage);
    mouse.release();
    await ended(stage, done);
  });
});

describe('several pointers: the release is told by the pointer of the latest press', () => {
  const pointer = (type: string, pointerId: number, buttons: number) =>
    document.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, buttons }));

  it('a pen that hovers beside a drag of the mouse does not end the wait', async () => {
    const { stage, done } = await pressed(create); // the mouse is the pointer 1

    pointer('pointermove', 2, 0);
    await waits(stage);
    shift(stage);
    mouse.release();
    await pass(50);
    expect(busy(stage)).toBe(false);
    expect(await done).toEqual({ ok: true });
    expect(openName(stage)).toBe('x');
    expect(place(stage)).toEqual(P1);
  });

  it('a pen has a new number at every press: the lost release of the second one is noticed', async () => {
    const stage = await edited();

    vi.useFakeTimers();
    pointer('pointerdown', 7, 1);
    pointer('pointerup', 7, 0);
    await pass(20);
    pointer('pointerdown', 8, 1);
    const done = create(stage);

    pointer('pointermove', 8, 1);
    await waits(stage);
    pointer('pointermove', 8, 0);
    await ended(stage, done);
  });
});

it('S-17 a renaming waits in the same way, the name is written once', async () => {
  const { stage: scene, done } = await pressed((stage) =>
    stage.session.rename(SCHEMA_X.id, 'renamed'),
  );

  await pass(5000);
  expect(busy(scene)).toBe(true);
  mouse.move(0);
  await pass(50);
  expect(busy(scene)).toBe(false);
  expect(await done).toEqual({ ok: true });
  expect(await listed(scene)).toContain('renamed');
  expect(scene.calls().filter((call) => call === `writeText ${SCHEMA_X.file}`)).toHaveLength(1);
});

it('a press without a move is waited for no longer than 1 s', async () => {
  const stage = await edited();

  vi.useFakeTimers();
  mouse.press();
  const done = create(stage);

  await pass(950);
  expect(busy(stage)).toBe(true);
  await pass(100);
  await ended(stage, done);
});

it('the window is closed while a long drag is waited for: the question of the window comes after 5 s', async () => {
  const { stage, done } = await pressed(create);
  const { guard, close } = guardOf(stage);
  const closing = close();

  await pass(4000);
  expect(guard.getState().open).toBe(false);
  await pass(1500);
  expect(guard.getState().open).toBe(true);
  guard.answer('cancel');
  await pass(50);
  shift(stage);
  mouse.release();
  await pass(50);
  // the shift is not saved: now it is the usual question of the window
  expect(guard.getState()).toMatchObject({ open: true, error: null });
  guard.answer('cancel');
  await closing.done;
  expect(closing.stopped()).toBe(true);
  expect(await done).toEqual({ ok: true });
  expect(openName(stage)).toBe('x');
  expect(place(stage)).toEqual(P1);
});
