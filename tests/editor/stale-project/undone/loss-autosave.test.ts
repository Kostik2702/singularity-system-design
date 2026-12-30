// @vitest-environment node
// Past the usual scenarios: a save found that X is gone and could not put it back. Asked every time: what lies on the
// disk, whether there is a copy, what the window says and whether the ways out ask.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { part, schemaOf, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import { advanceTime } from '@/storage/testing/tasks';
import {
  SCHEMA_D,
  LOSSES,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Z,
  atLook,
  comesBack,
  lose,
  owes,
  redo,
  refuseSheet,
  refused,
  createRoom,
  undo,
  whole,
} from '@tests/editor/stale-project/loss';
import type { Stage } from '@tests/editor/stale-project/loss';
import {
  FORWARD,
  REVERSED,
  allWrites,
  cancelQuestion,
  leaveQuietly,
  pairAt,
} from '@tests/editor/stale-project/move';
import { waitUntil } from '@tests/editor/stale-project/stage';

afterEach(() => vi.useRealTimers());

async function asks(stage: Stage) {
  await stage.leave();
  await cancelQuestion(stage);
}

describe('the autosave writes by its timer, nobody presses Ctrl+S', () => {
  it.each(LOSSES)('%s gone, undone while the contracts are written: X is whole', async (loss) => {
    vi.useFakeTimers();
    const stage = await createRoom({ autosave: true });

    stage.retitle('t1');
    const hook = atLook(stage, async () => {
      await lose(stage, loss);
      undo(stage);
    });

    await advanceTime(5000);
    expect(hook.fired()).toBe(true);
    await whole(stage);
  });

  it.each(LOSSES)(
    '%s gone, the return is refused, undone: no storm of writes, the question, then X',
    async (loss) => {
      vi.useFakeTimers();
      const stage = await createRoom({ autosave: true });

      stage.retitle('t1');
      refuseSheet(stage);

      atLook(stage, async () => {
        await lose(stage, loss);
        undo(stage);
      });

      await advanceTime(5000);
      owes(stage);
      const calls = stage.calls().length;

      await advanceTime(60_000);
      expect(stage.calls().length - calls).toBeLessThanOrEqual(10);
      owes(stage);
      await asks(stage);
      stage.storage.mend();
      // The next edit starts the timer
      stage.move(50);
      await advanceTime(5000);
      await whole(stage, { x: 50 });
    },
  );
});

describe('«Вернуть» after the refusal and «Отменить»', () => {
  it.each(LOSSES)('%s gone: the edit stands again, X goes back with it', async (loss) => {
    const stage = await createRoom();

    await refused(stage, loss, 'after the refusal');
    redo(stage);
    owes(stage);
    await asks(stage);
    stage.storage.mend();
    await stage.save();
    await whole(stage, { title: 't1' });
  });

  it.each(LOSSES)('%s gone, X came back from outside: its sheet stays', async (loss) => {
    const stage = await createRoom();

    await refused(stage, loss, 'the contracts are written');
    await comesBack(stage);
    const sheet = await stage.world.get(SCHEMA_X.file);

    redo(stage);
    stage.storage.mend();
    await stage.save();
    expect(await stage.world.get(SCHEMA_X.file)).toBe(sheet);
    expect(await stage.titleOnDisk()).toBe('t1');
    expect(stage.status()).toBe('saved');
  });

  it.each(LOSSES)(
    '%s gone, undone, then the sheet itself is edited: it is written',
    async (loss) => {
      const stage = await createRoom();

      await refused(stage, loss, 'the contracts are written');
      stage.move(50);
      stage.storage.mend();
      await stage.save();
      await whole(stage, { x: 50 });
    },
  );

  it.each(LOSSES)(
    '%s gone, the sheet edited, half written, then undone: the disk is what the window shows',
    async (loss) => {
      const stage = await createRoom();

      await refused(stage, loss, 'the contracts are written');
      stage.storage.mend();
      stage.move(50);
      stage.storage.break('writeText', 'project.json');
      await stage.save();
      undo(stage);
      stage.storage.mend();
      await stage.save();
      await waitUntil(() => expect(stage.status()).toBe('saved'));
      expect((await stage.nodeOnDisk()).x).toBe(0);
      await whole(stage);
    },
  );
});

describe('another schema is opened while the refusal stands', () => {
  it.each(LOSSES)(
    '%s gone: «Сохранить» in the question puts X back, and X opens again',
    async (loss) => {
      const stage = await createRoom();

      await refused(stage, loss, 'the contracts are written');
      stage.storage.mend();
      stage.session.select(SCHEMA_Z.id);
      await waitUntil(() => expect(stage.question()).not.toBeNull());
      stage.session.answerLeave('save');
      await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_Z.id));
      expect(await stage.titleOnDisk()).toBe('loaded');
      stage.session.select(SCHEMA_X.id);
      await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_X.id));
      await stage.open().contracts.enter();
      expect(stage.status()).toBe('saved');
      await leaveQuietly(stage);
    },
  );

  it.each(LOSSES)(
    '%s gone: «Сохранить» is refused again: X stays open and asks on',
    async (loss) => {
      const stage = await createRoom();

      await refused(stage, loss, 'the contracts are written');
      stage.session.select(SCHEMA_Z.id);
      await waitUntil(() => expect(stage.question()).not.toBeNull());
      stage.session.answerLeave('save');
      await waitUntil(() =>
        expect(stage.session.getSnapshot().isBusy && stage.question() === null).toBe(false),
      );

      if (stage.question() !== null) {
        await cancelQuestion(stage);
      }

      expect(stage.open().schemaId).toBe(SCHEMA_X.id);
      owes(stage);
      await asks(stage);
    },
  );

  it('the entry stayed, «Не сохранять», then back to X: refused, Z works on and nothing is written', async () => {
    const stage = await createRoom();

    await refused(stage, 'files', 'the contracts are written');
    stage.session.select(SCHEMA_Z.id);
    await waitUntil(() => expect(stage.question()).not.toBeNull());
    stage.session.answerLeave('discard');
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_Z.id));
    stage.storage.mend();
    const from = stage.storage.log.length;

    stage.session.select(SCHEMA_X.id);
    await waitUntil(() =>
      expect(stage.session.getSnapshot()).toMatchObject({ isBusy: false, isLoading: false }),
    );
    expect(allWrites(stage, from)).toEqual([]);
    expect(stage.session.getSnapshot().notice).not.toBeNull();
    expect(stage.status()).toBe('saved');
  });
});

describe('a reversal: the contracts are first, the return of the sheet is refused', () => {
  it.each(
    LOSSES.flatMap((loss) =>
      (['the edit stands', 'undone'] as const).map((edit) => [loss, edit] as const),
    ),
  )('%s gone, %s: no half on the disk, then the whole pair', async (loss, edit) => {
    const stage = await createRoom();

    stage.reverse();
    refuseSheet(stage);
    const hook = atLook(stage, async () => {
      await lose(stage, loss);

      if (edit === 'undone') {
        undo(stage);
      }
    });

    await stage.save();
    expect(hook.fired()).toBe(true);
    owes(stage);
    expect([await stage.world.has(SCHEMA_X.file), await stage.world.has(CONTRACTS_PATH_X)]).toEqual(
      [false, false],
    );
    const question = await stage.leave();

    expect(question.hasHalfSavedLink ?? false).toBe(false);
    await cancelQuestion(stage);
    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual(edit === 'undone' ? FORWARD : REVERSED);
  });

  it.each(LOSSES)(
    '%s gone, undone after the refusal, X came back from outside: it stays',
    async (loss) => {
      const stage = await createRoom();

      stage.reverse();
      refuseSheet(stage);
      atLook(stage, () => lose(stage, loss));
      await stage.save();
      undo(stage);
      owes(stage);
      await comesBack(stage);
      const before = part(await stage.world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X]);

      stage.storage.mend();
      await stage.save();
      expect(part(await stage.world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X])).toEqual(before);
      expect(stage.status()).toBe('saved');
    },
  );
});

describe('X is lost twice', () => {
  it.each(LOSSES)(
    '%s gone again before the contracts of the return: unsaved, the next save puts it back',
    async (loss) => {
      const stage = await createRoom();

      stage.retitle('t1');

      atLook(stage, async () => {
        await lose(stage, loss);
        undo(stage);
      });

      // Look 1 finds the loss; the return of the sheet looks twice; look 4 is of the contracts
      const again = atLook(stage, () => lose(stage, loss), 4);

      await stage.save();
      expect(again.fired()).toBe(true);
      owes(stage);
      expect(await stage.world.has(SCHEMA_X.file)).toBe(false);
      await stage.save();
      await whole(stage);
    },
  );

  it.each(LOSSES)(
    '%s gone once more after a save that put it back, with an edit undone again',
    async (loss) => {
      const stage = await createRoom();

      for (const title of ['t1', 't2']) {
        stage.retitle(title);
        const hook = atLook(stage, async () => {
          await lose(stage, loss);
          undo(stage);
        });

        await stage.save();
        expect(hook.fired()).toBe(true);
        await whole(stage);
        expect(await stage.copies()).toEqual([]);
      }
    },
  );
});

describe('Y takes the place while the refusal stands', () => {
  it.each(
    LOSSES.flatMap((loss) => ([true, false] as const).map((isUndone) => [loss, isUndone] as const)),
  )('%s gone, undone: %s: X lies beside, Y is untouched', async (loss, isUndone) => {
    const stage = await createRoom();

    await refused(stage, loss, isUndone ? 'the contracts are written' : null);
    await stage.dropEntry();
    await stage.world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_y', 'y')));
    await stage.world.put(CONTRACTS_PATH_X, toJsonText(contractsOf('sch_y')));
    await stage.world.edit((all) => [...all, { id: 'sch_y', file: SCHEMA_X.file, name: 'y' }]);
    const before = part(await stage.world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X]);

    stage.storage.mend();
    await stage.save();
    await whole(stage, { file: 'schemas/x-2.json', title: isUndone ? 'loaded' : 't1' });
    expect(part(await stage.world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X])).toEqual(before);
    expect(await stage.world.fileOf('sch_y')).toBe(SCHEMA_X.file);
    expect(await stage.copies()).toEqual([]);
  });
});

describe('another action while the refusal stands', () => {
  const ACTIONS: Record<string, (stage: Stage) => Promise<unknown>> = {
    'Z is renamed': (stage) => stage.session.rename(SCHEMA_Z.id, 'New'),
    'D is deleted': (stage) => stage.session.remove(SCHEMA_D.id),
    'X is renamed': (stage) => stage.session.rename(SCHEMA_X.id, 'x'),
  };

  it.each(
    Object.keys(ACTIONS).flatMap((what) =>
      LOSSES.flatMap((loss) =>
        ([true, false] as const).map((isMended) => [what, loss, isMended] as const),
      ),
    ),
  )('%s; %s gone, the disk is well by then: %s', async (what, loss, isMended) => {
    const stage = await createRoom();

    await refused(stage, loss, 'the contracts are written');

    if (isMended) {
      stage.storage.mend();
    }

    await ACTIONS[what]!(stage);
    await waitUntil(() => expect(stage.session.getSnapshot().isBusy).toBe(false));
    await waitUntil(() => expect(stage.open().persistence.underWay()).toBeNull());

    // "Saved" only over a whole X
    if (stage.status() === 'saved') {
      await whole(stage);
    } else {
      await asks(stage);
    }

    stage.storage.mend();
    await stage.save();
    await whole(stage);
    expect(await stage.copies()).toEqual([]);
  });
});

describe('the files of X came back without its entry, and a rename of Z brings the entry back', () => {
  it.each([
    ['the sheet of the save was written before the loss', true],
    ['the return was refused', false],
  ])('%s, the edit is undone: the sheet that came back stays', async (_, isWritten) => {
    const stage = await createRoom();

    if (isWritten) {
      stage.move(50);
      stage.retitle('t1');

      atLook(
        stage,
        async () => {
          await lose(stage, 'whole');
          undo(stage);
        },
        3,
      );

      await stage.save();
    } else {
      await refused(stage, 'whole', 'the contracts are written');
    }

    owes(stage);
    stage.storage.mend();
    await comesBack(stage);
    await stage.dropEntry();
    const sheet = await stage.world.get(SCHEMA_X.file);

    expect(await stage.session.rename(SCHEMA_Z.id, 'New')).toEqual({ ok: true });
    await waitUntil(() => expect(stage.open().persistence.underWay()).toBeNull());
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await stage.world.get(SCHEMA_X.file)).toBe(sheet);
    // The contracts that came with it are on the disk still: in their place or in a copy
    const all = await stage.world.snap();

    expect(Object.values(all).some((content) => content.includes('"theirs"'))).toBe(true);
  });
});
