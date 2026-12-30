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
import { mouse, type Mouse } from './sheet-press';

let m: Mouse;

// the code of the contracts is loaded before a reversal asks for it
beforeAll(() => import('@/features/editor/screen/session-contracts'));
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  m = mouse();
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  // the watch of the pointer is one for all the sessions of the file
  await m.down('header');
  await m.up();
});

describe('a reversal started during the wait', () => {
  type To = 'open Beta' | 'to the projects';
  const ENDS = ['before', 'after'] as const;
  const WAYS: To[] = ['open Beta', 'to the projects'];
  const broken = (ids: { alpha: string }) => contractsText(ids.alpha, { form: 'from the future' });
  const rest = (t: Stand) => {
    const { isBusy: busy, isUnlocked: unlocked } = t.session.getSnapshot();

    expect([busy, unlocked === true]).toEqual([false, false]);
  };

  /** The button is held, the way out chosen, "Reverse" pressed, and its read stands. */
  const begun = async (
    o: { autosave?: boolean; refused?: boolean; to?: To; earlier?: 'save' | 'discard' } = {},
  ) => {
    const to = o.to ?? 'open Beta';
    const t = await stand({
      autosave: o.earlier === undefined && (o.autosave ?? true),
      ...(o.refused ? { contracts: broken } : {}),
    });

    if (o.earlier !== undefined) {
      t.rename('earlier');
    }

    await m.down('pane');
    await t.go(to);

    if (o.earlier !== undefined) {
      expect(t.question()?.name).toBe('Alpha');
      await t.answer(o.earlier);
    }

    expect([t.taken(to), t.session.getSnapshot().isUnlocked]).toEqual([false, true]);
    const read = await t.wait();

    return { t, read, taken: () => t.taken(to) };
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
      await m.up(between);
    }

    await turns();
    expect([taken(), t.openId()]).toEqual([false, t.ids.alpha]);

    if (readEnds === 'before') {
      await m.up(between);
    } else {
      await t.release(read);
    }

    await turns();
  };

  function both<T>(all: readonly T[]) {
    return all.flatMap((a) => ENDS.map((e) => [a, e] as const));
  }

  it.each(both(WAYS))('done, autosave on: %s, the read ends %s the release', async (to, ends) => {
    const b = await begun({ to });

    await finish(b, ends);
    expect(b.taken()).toBe(true);
    expect(await b.t.pair()).toEqual(REVERSED);
    expect([b.t.questions, b.t.notices]).toEqual([[], []]);
    rest(b.t);
  });
  it.each(both(WAYS))('done, autosave off: %s, the read ends %s the release', async (to, ends) => {
    const b = await begun({ to, autosave: false });

    await finish(b, ends);
    expect(b.taken()).toBe(false);
    expect(b.t.questions).toEqual([{ name: 'Alpha', error: null }]);
    expect(await b.t.files()).toEqual(b.t.initial);
    await b.t.answer('save');
    expect(b.taken()).toBe(true);
    expect(await b.t.pair()).toEqual(REVERSED);
    rest(b.t);
  });
  it.each(ENDS)('with a change of the sheet, the read ends %s the release', async (ends) => {
    const b = await begun();

    await finish(b, ends, () => b.t.rename('moved'));
    expect(b.taken()).toBe(true);
    expect(await b.t.pair()).toEqual(REVERSED);
    expect((await b.t.schemaOnDisk()).nodes[0]!.name).toBe('moved');
    expect(b.t.questions).toEqual([]);
  });
  it.each(ENDS)(
    'with a change and a write of it, autosave off, the read ends %s the release',
    async (ends) => {
      const b = await begun({ autosave: false });

      b.t.rename('by a key');
      const write = holdWrite(b.t, b.t.paths.schema);

      b.t.box.commands.save();
      await turns();
      await finish(b, ends);
      expect([b.taken(), b.t.questions]).toEqual([false, []]);
      write.release();
      await turns();
      expect([b.taken(), b.t.questions]).toEqual([true, []]);
      expect(await b.t.pair()).toEqual(REVERSED);
      expect((await b.t.schemaOnDisk()).nodes[0]!.name).toBe('by a key');
    },
  );
  it.each(both([true, false]))(
    'refused, autosave %s: X stays with the reason, the read ends %s the release',
    async (autosave, ends) => {
      const b = await begun({ autosave, refused: true });

      await finish(b, ends);
      expect([b.taken(), b.t.openId()]).toEqual([false, b.t.ids.alpha]);
      expect(b.t.notice()).not.toBeNull();
      expect(b.t.notices).toHaveLength(1);
      expect(b.t.questions).toEqual([]);
      expect(await b.t.files()).toEqual(b.t.initial);
      rest(b.t);
      // the refusal has been told: the next choice goes
      await b.t.go('open Beta');
      expect(b.taken()).toBe(true);
    },
  );
  it('refused, and the way out is chosen again before the release: it goes', async () => {
    const b = await begun({ refused: true });

    await b.t.release(b.read);
    expect(b.t.notice()).not.toBeNull();
    await b.t.go('open Beta');
    await m.up();
    await turns();
    expect(b.taken()).toBe(true);
    rest(b.t);
  });
  it.each(ENDS)('"Save" about earlier changes, the read ends %s the release', async (ends) => {
    const b = await begun({ earlier: 'save' });

    await finish(b, ends);
    expect(b.taken()).toBe(true);
    expect(await b.t.pair()).toEqual(REVERSED);
    expect((await b.t.schemaOnDisk()).nodes[0]!.name).toBe('earlier');
    expect(b.t.questions).toHaveLength(1);
    rest(b.t);
  });
  it.each(ENDS)('"Save", refused %s the release: X stays with everything', async (ends) => {
    const b = await begun({ earlier: 'save', refused: true });

    await finish(b, ends);
    expect([b.taken(), b.t.openId(), b.t.nameOfA()]).toEqual([false, b.t.ids.alpha, 'earlier']);
    expect(b.t.notice()).not.toBeNull();
    rest(b.t);
    // nothing is given up: the next way out asks about the changes
    await b.t.go('open Beta');
    expect(b.t.questions).toHaveLength(2);
    await b.t.answer('save');
    expect(b.taken()).toBe(true);
    expect((await b.t.schemaOnDisk()).nodes[0]!.name).toBe('earlier');
  });
  // "Do not save" gives up all that was done to X, an unfinished reversal too: it is not waited for (G-6)
  it.each(both([false, true]))(
    '"Do not save", refused %s, the read ends %s the release: Y at once, X as it was',
    async (refused, ends) => {
      const b = await begun({ earlier: 'discard', refused });

      if (ends === 'before') {
        await b.t.release(b.read);
      }

      // a refusal is told over X, and goes with it
      expect([b.taken(), b.t.notice() !== null]).toEqual([false, refused && ends === 'before']);
      await m.up();
      await turns();
      expect(b.taken()).toBe(true);
      rest(b.t);

      if (ends === 'after') {
        await b.t.release(b.read);
      }

      await turns();
      expect([b.taken(), b.t.question(), b.t.questions.length]).toEqual([true, null, 1]);
      expect(await b.t.files()).toEqual(b.t.initial);
      expect(b.t.notice()).toBeNull();
      rest(b.t);
    },
  );
  it.each(ENDS)('the window is closed too, the read ends %s the release', async (ends) => {
    const b = await begun();
    const closing = b.t.closeWindow();

    await turns();
    expect(closing.state).toBe('deciding');

    if (ends === 'before') {
      await b.t.release(b.read);
    } else {
      await m.up();
    }

    await turns();
    expect(closing.state).toBe('deciding');

    if (ends === 'before') {
      await m.up();
    } else {
      await b.t.release(b.read);
    }

    await turns();
    expect(closing.state).toBe('closed');
    expect(await b.t.pair()).toEqual(REVERSED);
  });
  it('let go and pressed again at once: the reversal is waited for after the second press', async () => {
    const b = await begun();

    void m.up();
    await m.down('pane');
    await b.t.release(b.read);
    expect(b.taken()).toBe(false);
    await m.up();
    await turns();
    expect(b.taken()).toBe(true);
    expect(await b.t.pair()).toEqual(REVERSED);
  });
});
