// SSD-952 (tester): "Reverse" pressed by a key during the wait for a button held on the sheet. The session, the commands
// of the sheet and the contracts are the real ones. Alpha is open; the way out waits for the read of its contracts, a
// refused reversal keeps the user in Alpha with the reason (FR-5 of SSD-822).
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REVERSED,
  calm as turns,
  contractsText,
  holdWrite,
  stand,
  type Stand,
} from '@tests/editor/reverse-edge/leave-wait';
import { mountMouse, type Mouse } from './sheet-press';

let mouse: Mouse;

// the code of the contracts is loaded before a reversal asks for it
beforeAll(() => import('@/features/editor/screen/session-contracts'));
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mouse = mountMouse();
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  // the watch of the pointer is one for all the sessions of the file
  await mouse.down('header');
  await mouse.up();
});

describe('a reversal started during the wait', () => {
  type To = 'open Beta' | 'to the projects';
  const ENDS = ['before', 'after'] as const;
  const WAYS: To[] = ['open Beta', 'to the projects'];
  const broken = (ids: { alpha: string }) => contractsText(ids.alpha, { form: 'from the future' });
  const rest = (rig: Stand) => {
    const { isBusy: busy, isUnlocked: unlocked } = rig.session.getSnapshot();

    expect([busy, unlocked === true]).toEqual([false, false]);
  };

  /** The button is held, the way out chosen, "Reverse" pressed, and its read stands. */
  const begun = async (
    options: { autosave?: boolean; refused?: boolean; to?: To; earlier?: 'save' | 'discard' } = {},
  ) => {
    const to = options.to ?? 'open Beta';
    const rig = await stand({
      autosave: options.earlier === undefined && (options.autosave ?? true),
      ...(options.refused ? { contracts: broken } : {}),
    });

    if (options.earlier !== undefined) {
      rig.rename('earlier');
    }

    await mouse.down('pane');
    await rig.go(to);

    if (options.earlier !== undefined) {
      expect(rig.question()?.name).toBe('Alpha');
      await rig.answer(options.earlier);
    }

    expect([rig.taken(to), rig.session.getSnapshot().isUnlocked]).toEqual([false, true]);
    const read = await rig.wait();

    return { t: rig, read, taken: () => rig.taken(to) };
  };

  /** The read ends before the button is let go or after it; until both are over nobody leaves. */
  const finish = async (
    { t, read, taken }: Awaited<ReturnType<typeof begun>>,
    readEnds: (typeof ENDS)[number],
    between?: () => void,
  ) => {
    if (readEnds === 'before') {
      await t.release(read);
    } else {
      await mouse.up(between);
    }

    await turns();
    expect([taken(), t.openId()]).toEqual([false, t.ids.alpha]);

    if (readEnds === 'before') {
      await mouse.up(between);
    } else {
      await t.release(read);
    }

    await turns();
  };

  function both<Item>(all: readonly Item[]) {
    return all.flatMap((action) => ENDS.map((end) => [action, end] as const));
  }

  it.each(both(WAYS))('done, autosave on: %s, the read ends %s the release', async (to, ends) => {
    const gesture = await begun({ to });

    await finish(gesture, ends);
    expect(gesture.taken()).toBe(true);
    expect(await gesture.t.pair()).toEqual(REVERSED);
    expect([gesture.t.questions, gesture.t.notices]).toEqual([[], []]);
    rest(gesture.t);
  });
  it.each(both(WAYS))('done, autosave off: %s, the read ends %s the release', async (to, ends) => {
    const gesture = await begun({ to, autosave: false });

    await finish(gesture, ends);
    expect(gesture.taken()).toBe(false);
    expect(gesture.t.questions).toEqual([{ name: 'Alpha', error: null }]);
    expect(await gesture.t.files()).toEqual(gesture.t.initial);
    await gesture.t.answer('save');
    expect(gesture.taken()).toBe(true);
    expect(await gesture.t.pair()).toEqual(REVERSED);
    rest(gesture.t);
  });
  it.each(ENDS)('with a change of the sheet, the read ends %s the release', async (ends) => {
    const gesture = await begun();

    await finish(gesture, ends, () => gesture.t.rename('moved'));
    expect(gesture.taken()).toBe(true);
    expect(await gesture.t.pair()).toEqual(REVERSED);
    expect((await gesture.t.schemaOnDisk()).nodes[0]!.name).toBe('moved');
    expect(gesture.t.questions).toEqual([]);
  });
  it.each(ENDS)(
    'with a change and a write of it, autosave off, the read ends %s the release',
    async (ends) => {
      const gesture = await begun({ autosave: false });

      gesture.t.rename('by a key');
      const write = holdWrite(gesture.t, gesture.t.paths.schema);

      gesture.t.box.commands.save();
      await turns();
      await finish(gesture, ends);
      expect([gesture.taken(), gesture.t.questions]).toEqual([false, []]);
      write.release();
      await turns();
      expect([gesture.taken(), gesture.t.questions]).toEqual([true, []]);
      expect(await gesture.t.pair()).toEqual(REVERSED);
      expect((await gesture.t.schemaOnDisk()).nodes[0]!.name).toBe('by a key');
    },
  );
  it.each(both([true, false]))(
    'refused, autosave %s: X stays with the reason, the read ends %s the release',
    async (autosave, ends) => {
      const gesture = await begun({ autosave, refused: true });

      await finish(gesture, ends);
      expect([gesture.taken(), gesture.t.openId()]).toEqual([false, gesture.t.ids.alpha]);
      expect(gesture.t.notice()).not.toBeNull();
      expect(gesture.t.notices).toHaveLength(1);
      expect(gesture.t.questions).toEqual([]);
      expect(await gesture.t.files()).toEqual(gesture.t.initial);
      rest(gesture.t);
      // the refusal has been told: the next choice goes
      await gesture.t.go('open Beta');
      expect(gesture.taken()).toBe(true);
    },
  );
  it('refused, and the way out is chosen again before the release: it goes', async () => {
    const gesture = await begun({ refused: true });

    await gesture.t.release(gesture.read);
    expect(gesture.t.notice()).not.toBeNull();
    await gesture.t.go('open Beta');
    await mouse.up();
    await turns();
    expect(gesture.taken()).toBe(true);
    rest(gesture.t);
  });
  it.each(ENDS)('"Save" about earlier changes, the read ends %s the release', async (ends) => {
    const gesture = await begun({ earlier: 'save' });

    await finish(gesture, ends);
    expect(gesture.taken()).toBe(true);
    expect(await gesture.t.pair()).toEqual(REVERSED);
    expect((await gesture.t.schemaOnDisk()).nodes[0]!.name).toBe('earlier');
    expect(gesture.t.questions).toHaveLength(1);
    rest(gesture.t);
  });
  it.each(ENDS)('"Save", refused %s the release: X stays with everything', async (ends) => {
    const gesture = await begun({ earlier: 'save', refused: true });

    await finish(gesture, ends);
    expect([gesture.taken(), gesture.t.openId(), gesture.t.nameOfA()]).toEqual([
      false,
      gesture.t.ids.alpha,
      'earlier',
    ]);
    expect(gesture.t.notice()).not.toBeNull();
    rest(gesture.t);
    // nothing is given up: the next way out asks about the changes
    await gesture.t.go('open Beta');
    expect(gesture.t.questions).toHaveLength(2);
    await gesture.t.answer('save');
    expect(gesture.taken()).toBe(true);
    expect((await gesture.t.schemaOnDisk()).nodes[0]!.name).toBe('earlier');
  });
  // "Do not save" gives up all that was done to X, an unfinished reversal too: it is not waited for (G-6)
  it.each(both([false, true]))(
    '"Do not save", refused %s, the read ends %s the release: Y at once, X as it was',
    async (refused, ends) => {
      const gesture = await begun({ earlier: 'discard', refused });

      if (ends === 'before') {
        await gesture.t.release(gesture.read);
      }

      // a refusal is told over X, and goes with it
      expect([gesture.taken(), gesture.t.notice() !== null]).toEqual([
        false,
        refused && ends === 'before',
      ]);
      await mouse.up();
      await turns();
      expect(gesture.taken()).toBe(true);
      rest(gesture.t);

      if (ends === 'after') {
        await gesture.t.release(gesture.read);
      }

      await turns();
      expect([gesture.taken(), gesture.t.question(), gesture.t.questions.length]).toEqual([
        true,
        null,
        1,
      ]);
      expect(await gesture.t.files()).toEqual(gesture.t.initial);
      expect(gesture.t.notice()).toBeNull();
      rest(gesture.t);
    },
  );
  it.each(ENDS)('the window is closed too, the read ends %s the release', async (ends) => {
    const gesture = await begun();
    const closing = gesture.t.closeWindow();

    await turns();
    expect(closing.state).toBe('deciding');

    if (ends === 'before') {
      await gesture.t.release(gesture.read);
    } else {
      await mouse.up();
    }

    await turns();
    expect(closing.state).toBe('deciding');

    if (ends === 'before') {
      await mouse.up();
    } else {
      await gesture.t.release(gesture.read);
    }

    await turns();
    expect(closing.state).toBe('closed');
    expect(await gesture.t.pair()).toEqual(REVERSED);
  });
  it('let go and pressed again at once: the reversal is waited for after the second press', async () => {
    const gesture = await begun();

    void mouse.up();
    await mouse.down('pane');
    await gesture.t.release(gesture.read);
    expect(gesture.taken()).toBe(false);
    await mouse.up();
    await turns();
    expect(gesture.taken()).toBe(true);
    expect(await gesture.t.pair()).toEqual(REVERSED);
  });
});
