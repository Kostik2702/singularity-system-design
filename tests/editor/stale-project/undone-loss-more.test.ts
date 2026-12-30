// @vitest-environment node
// SSD-944 (tester): past the scenarios. A save found that X is gone and could not put it back; what the person or the
// other program does next. Asked every time: what lies on the disk, whether there is a copy, what the window says and
// whether the ways out ask.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { part, schemaOf, contractsOf, text } from '@tests/storage/stale-project/support';
import {
  D,
  LOSSES,
  X,
  XC,
  Z,
  atLook,
  comesBack,
  lose,
  owes,
  redo,
  refuseSheet,
  refused,
  room,
  undo,
  whole,
} from './loss';
import type { Stage } from './loss';
import { FORWARD, REVERSED, allWrites, cancelQuestion, leaveQuietly, pairAt } from './move';
import { until } from './stage';

afterEach(() => vi.useRealTimers());
const sleep = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const asks = async (s: Stage) => {
  await s.leave();
  await cancelQuestion(s);
};

describe('the autosave writes by its timer, nobody presses Ctrl+S', () => {
  it.each(LOSSES)('%s gone, undone while the contracts are written: X is whole', async (loss) => {
    vi.useFakeTimers();
    const s = await room({ autosave: true });

    s.retitle('t1');
    const hook = atLook(s, async () => {
      await lose(s, loss);
      undo(s);
    });

    await sleep(5000);
    expect(hook.fired()).toBe(true);
    await whole(s);
  });
  it.each(LOSSES)(
    '%s gone, the return is refused, undone: no storm of writes, the question, then X',
    async (loss) => {
      vi.useFakeTimers();
      const s = await room({ autosave: true });

      s.retitle('t1');
      refuseSheet(s);
      atLook(s, async () => {
        await lose(s, loss);
        undo(s);
      });
      await sleep(5000);
      owes(s);
      const calls = s.calls().length;

      await sleep(60_000);
      expect(s.calls().length - calls).toBeLessThanOrEqual(10);
      owes(s);
      await asks(s);
      s.st.mend();
      // the next edit starts the timer
      s.move(50);
      await sleep(5000);
      await whole(s, { x: 50 });
    },
  );
});

describe('«Вернуть» after the refusal and «Отменить»', () => {
  it.each(LOSSES)('%s gone: the edit stands again, X goes back with it', async (loss) => {
    const s = await room();

    await refused(s, loss, 'after the refusal');
    redo(s);
    owes(s);
    await asks(s);
    s.st.mend();
    await s.save();
    await whole(s, { title: 't1' });
  });
  it.each(LOSSES)('%s gone, X came back from outside: its sheet stays', async (loss) => {
    const s = await room();

    await refused(s, loss, 'the contracts are written');
    await comesBack(s);
    const sheet = await s.w.get(X.file);

    redo(s);
    s.st.mend();
    await s.save();
    expect(await s.w.get(X.file)).toBe(sheet);
    expect(await s.titleOnDisk()).toBe('t1');
    expect(s.status()).toBe('saved');
  });
  it.each(LOSSES)(
    '%s gone, undone, then the sheet itself is edited: it is written',
    async (loss) => {
      const s = await room();

      await refused(s, loss, 'the contracts are written');
      s.move(50);
      s.st.mend();
      await s.save();
      await whole(s, { x: 50 });
    },
  );
  it.each(LOSSES)(
    '%s gone, the sheet edited, half written, then undone: the disk is what the window shows',
    async (loss) => {
      const s = await room();

      await refused(s, loss, 'the contracts are written');
      s.st.mend();
      s.move(50);
      s.st.break('writeText', 'project.json');
      await s.save();
      undo(s);
      s.st.mend();
      await s.save();
      await until(() => expect(s.status()).toBe('saved'));
      expect((await s.nodeOnDisk()).x).toBe(0);
      await whole(s);
    },
  );
});

describe('another schema is opened while the refusal stands', () => {
  it.each(LOSSES)(
    '%s gone: «Сохранить» in the question puts X back, and X opens again',
    async (loss) => {
      const s = await room();

      await refused(s, loss, 'the contracts are written');
      s.st.mend();
      s.session.select(Z.id);
      await until(() => expect(s.question()).not.toBeNull());
      s.session.answerLeave('save');
      await until(() => expect(s.open().schemaId).toBe(Z.id));
      expect(await s.titleOnDisk()).toBe('loaded');
      s.session.select(X.id);
      await until(() => expect(s.open().schemaId).toBe(X.id));
      await s.open().contracts.enter();
      expect(s.status()).toBe('saved');
      await leaveQuietly(s);
    },
  );
  it.each(LOSSES)(
    '%s gone: «Сохранить» is refused again: X stays open and asks on',
    async (loss) => {
      const s = await room();

      await refused(s, loss, 'the contracts are written');
      s.session.select(Z.id);
      await until(() => expect(s.question()).not.toBeNull());
      s.session.answerLeave('save');
      await until(() =>
        expect(s.session.getSnapshot().isBusy && s.question() === null).toBe(false),
      );

      if (s.question() !== null) {
        await cancelQuestion(s);
      }

      expect(s.open().schemaId).toBe(X.id);
      owes(s);
      await asks(s);
    },
  );
  it('the entry stayed, «Не сохранять», then back to X: refused, Z works on and nothing is written', async () => {
    const s = await room();

    await refused(s, 'files', 'the contracts are written');
    s.session.select(Z.id);
    await until(() => expect(s.question()).not.toBeNull());
    s.session.answerLeave('discard');
    await until(() => expect(s.open().schemaId).toBe(Z.id));
    s.st.mend();
    const from = s.st.log.length;

    s.session.select(X.id);
    await until(() =>
      expect(s.session.getSnapshot()).toMatchObject({ isBusy: false, isLoading: false }),
    );
    expect(allWrites(s, from)).toEqual([]);
    expect(s.session.getSnapshot().notice).not.toBeNull();
    expect(s.status()).toBe('saved');
  });
});

describe('a reversal: the contracts are first, the return of the sheet is refused', () => {
  it.each(
    LOSSES.flatMap((loss) =>
      (['the edit stands', 'undone'] as const).map((e) => [loss, e] as const),
    ),
  )('%s gone, %s: no half on the disk, then the whole pair', async (loss, edit) => {
    const s = await room();

    s.reverse();
    refuseSheet(s);
    const hook = atLook(s, async () => {
      await lose(s, loss);

      if (edit === 'undone') {
        undo(s);
      }
    });

    await s.save();
    expect(hook.fired()).toBe(true);
    owes(s);
    expect([await s.w.has(X.file), await s.w.has(XC)]).toEqual([false, false]);
    const question = await s.leave();

    expect(question.hasHalfSavedLink ?? false).toBe(false);
    await cancelQuestion(s);
    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await pairAt(s, X.file)).toEqual(edit === 'undone' ? FORWARD : REVERSED);
  });
  it.each(LOSSES)(
    '%s gone, undone after the refusal, X came back from outside: it stays',
    async (loss) => {
      const s = await room();

      s.reverse();
      refuseSheet(s);
      atLook(s, () => lose(s, loss));
      await s.save();
      undo(s);
      owes(s);
      await comesBack(s);
      const before = part(await s.w.snap(), [X.file, XC]);

      s.st.mend();
      await s.save();
      expect(part(await s.w.snap(), [X.file, XC])).toEqual(before);
      expect(s.status()).toBe('saved');
    },
  );
});

describe('X is lost twice', () => {
  it.each(LOSSES)(
    '%s gone again before the contracts of the return: unsaved, the next save puts it back',
    async (loss) => {
      const s = await room();

      s.retitle('t1');
      atLook(s, async () => {
        await lose(s, loss);
        undo(s);
      });
      // look 1 finds the loss; the return of the sheet looks twice; look 4 is of the contracts
      const again = atLook(s, () => lose(s, loss), 4);

      await s.save();
      expect(again.fired()).toBe(true);
      owes(s);
      expect(await s.w.has(X.file)).toBe(false);
      await s.save();
      await whole(s);
    },
  );
  it.each(LOSSES)(
    '%s gone once more after a save that put it back, with an edit undone again',
    async (loss) => {
      const s = await room();

      for (const title of ['t1', 't2']) {
        s.retitle(title);
        const hook = atLook(s, async () => {
          await lose(s, loss);
          undo(s);
        });

        await s.save();
        expect(hook.fired()).toBe(true);
        await whole(s);
        expect(await s.copies()).toEqual([]);
      }
    },
  );
});

describe('Y takes the place while the refusal stands', () => {
  it.each(
    LOSSES.flatMap((loss) => ([true, false] as const).map((undone) => [loss, undone] as const)),
  )('%s gone, undone: %s: X lies beside, Y is untouched', async (loss, undone) => {
    const s = await room();

    await refused(s, loss, undone ? 'the contracts are written' : null);
    await s.dropEntry();
    await s.w.put(X.file, text(schemaOf('sch_y', 'y')));
    await s.w.put(XC, text(contractsOf('sch_y')));
    await s.w.edit((all) => [...all, { id: 'sch_y', file: X.file, name: 'y' }]);
    const before = part(await s.w.snap(), [X.file, XC]);

    s.st.mend();
    await s.save();
    await whole(s, { file: 'schemas/x-2.json', title: undone ? 'loaded' : 't1' });
    expect(part(await s.w.snap(), [X.file, XC])).toEqual(before);
    expect(await s.w.fileOf('sch_y')).toBe(X.file);
    expect(await s.copies()).toEqual([]);
  });
});

describe('another action while the refusal stands', () => {
  const ACTIONS: Record<string, (s: Stage) => Promise<unknown>> = {
    'Z is renamed': (s) => s.session.rename(Z.id, 'New'),
    'D is deleted': (s) => s.session.remove(D.id),
    'X is renamed': (s) => s.session.rename(X.id, 'x'),
  };

  it.each(
    Object.keys(ACTIONS).flatMap((what) =>
      LOSSES.flatMap((loss) =>
        ([true, false] as const).map((mended) => [what, loss, mended] as const),
      ),
    ),
  )('%s; %s gone, the disk is well by then: %s', async (what, loss, mended) => {
    const s = await room();

    await refused(s, loss, 'the contracts are written');

    if (mended) {
      s.st.mend();
    }

    await ACTIONS[what]!(s);
    await until(() => expect(s.session.getSnapshot().isBusy).toBe(false));
    await until(() => expect(s.open().persistence.underWay()).toBeNull());

    // «Сохранено» only over a whole X
    if (s.status() === 'saved') {
      await whole(s);
    } else {
      await asks(s);
    }

    s.st.mend();
    await s.save();
    await whole(s);
    expect(await s.copies()).toEqual([]);
  });
});

describe('the files of X came back without its entry, and a rename of Z brings the entry back', () => {
  it.each([
    ['the sheet of the save was written before the loss', true],
    ['the return was refused', false],
  ])('%s, the edit is undone: the sheet that came back stays', async (_n, written) => {
    const s = await room();

    if (written) {
      s.move(50);
      s.retitle('t1');
      atLook(
        s,
        async () => {
          await lose(s, 'whole');
          undo(s);
        },
        3,
      );
      await s.save();
    } else {
      await refused(s, 'whole', 'the contracts are written');
    }

    owes(s);
    s.st.mend();
    await comesBack(s);
    await s.dropEntry();
    const sheet = await s.w.get(X.file);

    expect(await s.session.rename(Z.id, 'New')).toEqual({ ok: true });
    await until(() => expect(s.open().persistence.underWay()).toBeNull());
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.w.get(X.file)).toBe(sheet);
    // the contracts that came with it are on the disk still: in their place or in a copy
    const all = await s.w.snap();

    expect(Object.values(all).some((content) => content.includes('"theirs"'))).toBe(true);
  });
});
