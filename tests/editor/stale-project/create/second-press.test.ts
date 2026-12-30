// A button pressed while a creation waits for the save under way: whether to ask about the unsaved changes is decided
// after its release, when the click of that press has already done its work.
import { afterEach, describe, expect, it } from 'vitest';
import { StorageError } from '@/storage/errors';
import { CONTRACTS_PATH_X, edited } from '@tests/editor/stale-project/stage';
import type { Stage } from '@tests/editor/stale-project/stage';
import { NEW, mouse, parkedIn, questions, until } from './edit';

afterEach(() => mouse.cancel());

/** The next write of the contracts waits for `go` and then fails. */
function parkRefused(room: Stage) {
  let reach = () => {};
  let go = () => {};
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    go = resolve;
  });

  room.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, async () => {
    reach();
    await gate;

    throw new StorageError('io', 'refused', { path: CONTRACTS_PATH_X });
  });

  return { reached, go };
}

/** A creation with a button pressed after it; the save it waited for failed and left the edit unsaved. */
async function createUnderPress() {
  const room = await edited();

  room.retitle('second');
  const write = parkRefused(room);
  const saving = room.save();

  await parkedIn(write, saving);
  const asked = questions(room);
  const done = room.session.create('new');

  mouse.press();
  write.go();
  await saving;
  // The creation goes on as far as the press lets it
  await new Promise((resolve) => setTimeout(resolve, 50));

  return { room, asked, done };
}

describe('a creation with a button pressed while it waits', () => {
  it('asks nothing about changes that the click of that press saved', async () => {
    const { room, asked, done } = await createUnderPress();

    const clicked = room.save();

    mouse.release();
    await clicked;

    // Either the new schema is written or the question is up
    await until(async () => {
      const isWritten = await room.world.has(NEW);

      expect(isWritten || room.question() !== null).toBe(true);
    });

    expect(asked()).toBe(0);
    expect(await done).toEqual({ ok: true });
  });

  it('asks about changes still unsaved only once the button is let go', async () => {
    const { room, asked, done } = await createUnderPress();
    const askedWhilePressed = asked();

    mouse.release();
    await until(() => expect(room.question()).not.toBeNull());

    expect(askedWhilePressed).toBe(0);
    expect(asked()).toBe(1);
    room.session.answerLeave('cancel');
    await done;
  });
});
