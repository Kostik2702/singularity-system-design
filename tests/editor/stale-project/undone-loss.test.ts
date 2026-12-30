// @vitest-environment node
// SSD-944 (tester), S-1, S-2, S-5 to S-8, S-11 and S-12: a write finds that X is gone, and the edit it began with is
// undone meanwhile. The session over a storage with a journal; what is on the disk is read past the application, and the
// expectations come from the scenarios of the ticket.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { namesake, part } from '@tests/storage/stale-project/support';
import {
  LOSSES,
  X,
  XC,
  Z,
  atLook,
  comesBack,
  lose,
  owes,
  redo,
  refused,
  room,
  savedAfter,
  undo,
  whole,
} from './loss';
import type { Loss, Stage, When } from './loss';
import {
  allWrites,
  cancelQuestion,
  discardBy,
  guardOf,
  leaveQuietly,
  pairAt,
  reopened,
} from './move';
import { takeOut } from './move';
import { until } from './stage';

afterEach(() => vi.useRealTimers());

const shown = (s: Stage) => {
  const { returned, notice, removed } = s.session.getSnapshot();

  return { returned: [...returned], notice: notice?.kind ?? null, removed: [...removed] };
};

const lie = async (s: Stage) => ({ names: await s.w.names(), places: await s.w.places() });

describe('S-1: «Отменить» while the contracts are written does not keep X from coming back', () => {
  const ACTS: Record<string, (s: Stage) => void> = {
    undone: undo,
    'undone and done again': (s) => {
      undo(s);
      redo(s);
    },
    'undone, and a node moved': (s) => {
      undo(s);
      s.move(50);
    },
  };

  it.each([
    ['undone', 'files', false, 'loaded', 0],
    ['undone', 'whole', false, 'loaded', 0],
    ['undone', 'files', true, 'loaded', 0],
    ['undone', 'whole', true, 'loaded', 0],
    ['undone and done again', 'files', false, 't1', 0],
    ['undone, and a node moved', 'whole', false, 'loaded', 50],
  ] as const)('%s, %s gone, autosave %s: «%s»', async (what, loss, autosave, title, x) => {
    const go = async (act: (s: Stage) => void) => {
      const s = await room({ autosave });

      s.retitle('t1');
      const hook = atLook(s, async () => {
        await lose(s, loss);
        act(s);
      });
      const told = savedAfter(s);

      await s.save();
      await until(() => expect(s.status()).toBe('saved'));
      expect(hook.fired()).toBe(true);

      return { s, told };
    };

    const { s, told } = await go(ACTS[what]!);

    // «Сохранено» came once, after the last write of X
    expect(told.at).toEqual([s.st.log.length]);
    await whole(s, { title, x });
    const again = await reopened(s);

    expect(again.schema).toMatchObject({ ok: true, value: { id: X.id } });
    expect(again.contracts).toMatchObject({
      ok: true,
      value: { kind: 'ours', doc: { edges: { e_1: [{ title }] } } },
    });
    // the files, the entries and what the person is told are those of the same save without «Отменить»
    const { s: plain } = await go(() => {});

    expect(await lie(s)).toEqual(await lie(plain));
    expect(shown(s)).toEqual(shown(plain));
    expect(shown(s).returned).toEqual(loss === 'whole' ? [X.id] : []);
    await leaveQuietly(s);
  });
});

describe('S-2: Y has taken the place of X, the edit is undone', () => {
  it.each([
    ['before the look at project.json', true],
    ['right before the write of x.contracts.json', false],
  ])('%s: X lies beside it', async (_n, early) => {
    const run = async (undone: boolean) => {
      const s = await room();

      s.retitle('t1');
      let put: Record<string, string> = {};
      const come = async () => {
        await namesake(s.w);
        put = await s.w.snap();

        if (undone) {
          undo(s);
        }
      };

      if (early) {
        atLook(s, come);
      } else {
        s.st.before('writeText', XC, 1, come);
      }

      await s.save();
      expect(put[X.file]).toBeDefined();

      return { s, put };
    };

    const { s, put } = await run(true);

    await whole(s, { file: 'schemas/x-2.json' });
    const now = await s.w.snap();

    expect(now[X.file]).toBe(put[X.file]);

    if (early) {
      expect(now[XC]).toBe(put[XC]);
    } else {
      expect(now[XC], 'the limit Р-23').toBeUndefined();
    }

    const y = (JSON.parse(put[X.file]!) as { id: string }).id;

    expect(await s.w.fileOf(y)).toBe(X.file);
    const { s: plain } = await run(false);

    expect(await s.w.names()).toEqual(await plain.w.names());
    expect(shown(s).returned).toEqual(shown(plain).returned);
  });
});

const ROWS = [
  ['files', 'the contracts are written'],
  ['whole', 'the contracts are written'],
  ['whole', 'the sheet is written'],
  ['files', 'after the refusal'],
] as const satisfies readonly (readonly [Loss, When])[];

describe('S-5: X could not be put back, the edit is undone', () => {
  it.each(ROWS)('%s gone, undone: %s: the error stands, both ways out ask', async (loss, when) => {
    const s = await room();

    await refused(s, loss, when);
    owes(s);
    expect(s.open().persistence.hasRefusedContracts).toBe(false);
    await s.leave();
    await cancelQuestion(s);

    for (const autosave of [false, true]) {
      const { guard, close } = guardOf(s, autosave);
      const closing = close();

      await until(() => expect(guard.getState()).toMatchObject({ open: true, isBusy: false }));
      guard.answer('cancel');
      await closing.done;
      expect(closing.stopped()).toBe(true);
    }

    owes(s);
    s.st.mend();
    await s.save();
    await whole(s);
    await leaveQuietly(s);
  });
  it.each(ROWS)('the autosave is on, %s gone, undone: %s', async (loss, when) => {
    const s = await room({ autosave: true });

    await refused(s, loss, when);
    owes(s);
    const question = await s.leave();

    expect(question.error).not.toBeNull();
    await cancelQuestion(s);
    s.st.mend();
    await s.save();
    await whole(s);
  });
  it.each(
    ROWS.flatMap((row) =>
      (['leave', 'close', 'select'] as const).map((by) => [...row, by] as const),
    ),
  )('%s gone, undone: %s; «Не сохранять» by %s writes nothing', async (loss, when, by) => {
    const s = await room();

    await refused(s, loss, when);
    owes(s);
    s.st.mend();
    const before = await s.w.snap();
    const from = s.st.log.length;

    await discardBy[by](s);
    expect(await s.w.snap()).toEqual(before);
    expect(allWrites(s, from)).toEqual([]);
  });
});

describe('S-6: refused, undone, and X came back from outside with another sheet', () => {
  it.each([
    ['files', 'the contracts are written'],
    ['whole', 'the contracts are written'],
    ['whole', 'the sheet is written'],
    ['files', 'after the refusal'],
    ['whole', 'after the refusal'],
  ] as const)('%s gone, undone: %s: both files stay byte for byte', async (loss, when) => {
    const s = await room();

    await refused(s, loss, when);
    const told = s.status();

    await comesBack(s);
    const before = part(await s.w.snap(), [X.file, XC]);

    s.st.mend();
    await s.save();
    expect(part(await s.w.snap(), [X.file, XC])).toEqual(before);
    expect(await s.copies()).toEqual([]);
    expect(s.status()).toBe('saved');
    // green before the ticket up to here: nothing was owed, so nothing was written
    expect(told, 'what the window said of the refusal').toBe('error');
  });
  it.each(LOSSES)(
    '%s gone: the sheet alone came back: the contracts of the window go beside it',
    async (loss) => {
      const s = await room();

      await refused(s, loss, 'the contracts are written');
      await comesBack(s, null);
      const sheet = await s.w.get(X.file);

      s.st.mend();
      await s.save();
      expect(await s.w.get(X.file)).toBe(sheet);
      expect(await s.titleOnDisk()).toBe('loaded');
      expect(s.status()).toBe('saved');
    },
  );
});

describe('S-11: refused, the edit of the contract stands, X came back from outside with another sheet', () => {
  it.each(LOSSES)('%s gone: the sheet stays, the edited contracts lie beside it', async (loss) => {
    const s = await room();

    await refused(s, loss, null);
    owes(s);
    await comesBack(s);
    const sheet = await s.w.get(X.file);

    s.st.mend();
    await s.save();
    expect(await s.w.get(X.file)).toBe(sheet);
    expect(await s.titleOnDisk()).toBe('t1');
    expect(s.status()).toBe('saved');
  });
});

describe('S-12: the sheet of the cycle is written, X is erased before its contracts are', () => {
  it.each([
    ['undone once', 1, 'files', 50, 'loaded'],
    ['undone once', 1, 'whole', 50, 'loaded'],
    ['undone twice', 2, 'files', 0, 'loaded'],
    ['undone twice', 2, 'whole', 0, 'loaded'],
    ['nothing done', 0, 'files', 50, 't1'],
  ] as const)('%s (%i), %s gone', async (_n, times, loss, x, title) => {
    const s = await room();

    s.move(50);
    s.retitle('t1');
    let sheet: number | null = null;
    // the write of the sheet looks at project.json twice
    const hook = atLook(
      s,
      async () => {
        sheet = (await s.nodeOnDisk()).x;
        await lose(s, loss);

        for (let i = 0; i < times; i += 1) {
          undo(s);
        }
      },
      3,
    );

    await s.save();
    expect(hook.fired()).toBe(true);
    expect(sheet, 'the sheet of this cycle was written').toBe(50);
    owes(s);
    await s.leave();
    await cancelQuestion(s);
    await s.save();
    await whole(s, { x, title });
  });
});

describe('S-7: X is gone and nothing was written: it does not come back by itself', () => {
  it.each([
    [true, 'files', false],
    [true, 'whole', true],
    [false, 'whole', true],
  ] as const)('autosave %s, %s gone, edited and undone: %s', async (autosave, loss, touched) => {
    vi.useFakeTimers();
    const s = await room({ autosave });

    await lose(s, loss);
    const before = await s.w.snap();

    if (touched) {
      s.retitle('t1');
      await vi.advanceTimersByTimeAsync(100);
      undo(s);
    }

    await vi.advanceTimersByTimeAsync(3000);
    expect(s.calls()).toEqual([]);
    expect(await s.w.snap()).toEqual(before);
    expect(s.status()).toBe('saved');
  });
  it('the control: an edit that stands is written by the timer', async () => {
    vi.useFakeTimers();
    const s = await room({ autosave: true });

    await lose(s, 'files');
    s.retitle('t1');
    await vi.advanceTimersByTimeAsync(3000);
    expect(await s.titleOnDisk()).toBe('t1');
  });
});

describe('S-8: a write of another order finds the loss', () => {
  it.each(LOSSES)('a reversal, the contracts go first; %s gone, undone', async (loss) => {
    const s = await room();

    s.reverse();
    const hook = atLook(s, async () => {
      await lose(s, loss);
      undo(s);
    });

    await s.save();
    expect(hook.fired()).toBe(true);
    await whole(s);
  });
  it.each(LOSSES)(
    'the quiet write after a rename of Z; %s gone, edited and undone',
    async (loss) => {
      const s = await room();

      await takeOut(s, [XC]);
      const hook = atLook(
        s,
        async () => {
          expect(await s.w.fileOf(X.id), 'the rename brought the entry back').toBe(X.file);
          expect(await s.w.has(XC)).toBe(false);
          await lose(s, loss);
          s.retitle('t1');
          undo(s);
        },
        3,
      );

      expect(await s.session.rename(Z.id, 'New')).toEqual({ ok: true });
      await until(() => expect(s.open().persistence.underWay()).toBeNull());
      expect(hook.fired()).toBe(true);
      expect(await pairAt(s, X.file)).not.toBeNull();
      await whole(s);
    },
  );
});
