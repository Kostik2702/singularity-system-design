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

    return { rig, read, taken: () => rig.taken(to) };
  };

  /** The read ends before the button is let go or after it; until both are over nobody leaves. */
  const finish = async (
    { rig, read, taken }: Awaited<ReturnType<typeof begun>>,
    readEnds: (typeof ENDS)[number],
    between?: () => void,
  ) => {
    if (readEnds === 'before') {
      await rig.release(read);
    } else {
      await mouse.up({ drop: between });
    }

    await turns();
    expect([taken(), rig.openId()]).toEqual([false, rig.ids.alpha]);

    if (readEnds === 'before') {
      await mouse.up({ drop: between });
    } else {
      await rig.release(read);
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
    expect(await gesture.rig.pair()).toEqual(REVERSED);
    expect([gesture.rig.questions, gesture.rig.notices]).toEqual([[], []]);
    rest(gesture.rig);
  });
  it.each(both(WAYS))('done, autosave off: %s, the read ends %s the release', async (to, ends) => {
    const gesture = await begun({ to, autosave: false });

    await finish(gesture, ends);
    expect(gesture.taken()).toBe(false);
    expect(gesture.rig.questions).toEqual([{ name: 'Alpha', error: null }]);
    expect(await gesture.rig.files()).toEqual(gesture.rig.initial);
    await gesture.rig.answer('save');
    expect(gesture.taken()).toBe(true);
    expect(await gesture.rig.pair()).toEqual(REVERSED);
    rest(gesture.rig);
  });
  it.each(ENDS)('with a change of the sheet, the read ends %s the release', async (ends) => {
    const gesture = await begun();

    await finish(gesture, ends, () => gesture.rig.rename('moved'));
    expect(gesture.taken()).toBe(true);
    expect(await gesture.rig.pair()).toEqual(REVERSED);
    expect((await gesture.rig.schemaOnDisk()).nodes[0]!.name).toBe('moved');
    expect(gesture.rig.questions).toEqual([]);
  });
  it.each(ENDS)(
    'with a change and a write of it, autosave off, the read ends %s the release',
    async (ends) => {
      const gesture = await begun({ autosave: false });

      gesture.rig.rename('by a key');
      const write = holdWrite(gesture.rig, gesture.rig.paths.schema);

      gesture.rig.box.commands.save();
      await turns();
      await finish(gesture, ends);
      expect([gesture.taken(), gesture.rig.questions]).toEqual([false, []]);
      write.release();
      await turns();
      expect([gesture.taken(), gesture.rig.questions]).toEqual([true, []]);
      expect(await gesture.rig.pair()).toEqual(REVERSED);
      expect((await gesture.rig.schemaOnDisk()).nodes[0]!.name).toBe('by a key');
    },
  );
  it.each(both([true, false]))(
    'refused, autosave %s: X stays with the reason, the read ends %s the release',
    async (autosave, ends) => {
      const gesture = await begun({ autosave, refused: true });

      await finish(gesture, ends);
      expect([gesture.taken(), gesture.rig.openId()]).toEqual([false, gesture.rig.ids.alpha]);
      expect(gesture.rig.notice()).not.toBeNull();
      expect(gesture.rig.notices).toHaveLength(1);
      expect(gesture.rig.questions).toEqual([]);
      expect(await gesture.rig.files()).toEqual(gesture.rig.initial);
      rest(gesture.rig);
      // the refusal has been told: the next choice goes
      await gesture.rig.go('open Beta');
      expect(gesture.taken()).toBe(true);
    },
  );
  it('refused, and the way out is chosen again before the release: it goes', async () => {
    const gesture = await begun({ refused: true });

    await gesture.rig.release(gesture.read);
    expect(gesture.rig.notice()).not.toBeNull();
    await gesture.rig.go('open Beta');
    await mouse.up();
    await turns();
    expect(gesture.taken()).toBe(true);
    rest(gesture.rig);
  });
  it.each(ENDS)('"Save" about earlier changes, the read ends %s the release', async (ends) => {
    const gesture = await begun({ earlier: 'save' });

    await finish(gesture, ends);
    expect(gesture.taken()).toBe(true);
    expect(await gesture.rig.pair()).toEqual(REVERSED);
    expect((await gesture.rig.schemaOnDisk()).nodes[0]!.name).toBe('earlier');
    expect(gesture.rig.questions).toHaveLength(1);
    rest(gesture.rig);
  });
  it.each(ENDS)('"Save", refused %s the release: X stays with everything', async (ends) => {
    const gesture = await begun({ earlier: 'save', refused: true });

    await finish(gesture, ends);
    expect([gesture.taken(), gesture.rig.openId(), gesture.rig.nameOfSchemaA()]).toEqual([
      false,
      gesture.rig.ids.alpha,
      'earlier',
    ]);
    expect(gesture.rig.notice()).not.toBeNull();
    rest(gesture.rig);
    // nothing is given up: the next way out asks about the changes
    await gesture.rig.go('open Beta');
    expect(gesture.rig.questions).toHaveLength(2);
    await gesture.rig.answer('save');
    expect(gesture.taken()).toBe(true);
    expect((await gesture.rig.schemaOnDisk()).nodes[0]!.name).toBe('earlier');
  });
  // "Do not save" gives up all that was done to X, an unfinished reversal too: it is not waited for (G-6)
  it.each(both([false, true]))(
    '"Do not save", refused %s, the read ends %s the release: Y at once, X as it was',
    async (refused, ends) => {
      const gesture = await begun({ earlier: 'discard', refused });

      if (ends === 'before') {
        await gesture.rig.release(gesture.read);
      }

      // a refusal is told over X, and goes with it
      expect([gesture.taken(), gesture.rig.notice() !== null]).toEqual([
        false,
        refused && ends === 'before',
      ]);
      await mouse.up();
      await turns();
      expect(gesture.taken()).toBe(true);
      rest(gesture.rig);

      if (ends === 'after') {
        await gesture.rig.release(gesture.read);
      }

      await turns();
      expect([gesture.taken(), gesture.rig.question(), gesture.rig.questions.length]).toEqual([
        true,
        null,
        1,
      ]);
      expect(await gesture.rig.files()).toEqual(gesture.rig.initial);
      expect(gesture.rig.notice()).toBeNull();
      rest(gesture.rig);
    },
  );
  it.each(ENDS)('the window is closed too, the read ends %s the release', async (ends) => {
    const gesture = await begun();
    const closing = gesture.rig.closeWindow();

    await turns();
    expect(closing.state).toBe('deciding');

    if (ends === 'before') {
      await gesture.rig.release(gesture.read);
    } else {
      await mouse.up();
    }

    await turns();
    expect(closing.state).toBe('deciding');

    if (ends === 'before') {
      await mouse.up();
    } else {
      await gesture.rig.release(gesture.read);
    }

    await turns();
    expect(closing.state).toBe('closed');
    expect(await gesture.rig.pair()).toEqual(REVERSED);
  });
  it('let go and pressed again at once: the reversal is waited for after the second press', async () => {
    const gesture = await begun();

    void mouse.up();
    await mouse.down('pane');
    await gesture.rig.release(gesture.read);
    expect(gesture.taken()).toBe(false);
    await mouse.up();
    await turns();
    expect(gesture.taken()).toBe(true);
    expect(await gesture.rig.pair()).toEqual(REVERSED);
  });
});
