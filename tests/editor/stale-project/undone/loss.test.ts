// @vitest-environment node
// A write finds that X is gone, and the edit it began with is undone meanwhile. The session runs over a storage with a
// journal; what is on the disk is read past the application.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { namesake, part } from '@tests/storage/stale-project/support';
import {
  LOSSES,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Z,
  atLook,
  comesBack,
  lose,
  owes,
  redo,
  refused,
  createRoom,
  savedAfter,
  undo,
  whole,
} from '@tests/editor/stale-project/loss';
import type { Loss, Stage, When } from '@tests/editor/stale-project/loss';
import {
  allWrites,
  cancelQuestion,
  discardBy,
  guardOf,
  leaveQuietly,
  pairAt,
  reopened,
} from '@tests/editor/stale-project/move';
import { takeOut } from '@tests/editor/stale-project/move';
import { waitUntil } from '@tests/editor/stale-project/stage';

afterEach(() => vi.useRealTimers());

function shown(stage: Stage) {
  const { returned, notice, removed } = stage.session.getSnapshot();

  return { returned: [...returned], notice: notice?.kind ?? null, removed: [...removed] };
}

async function lie(stage: Stage) {
  return { names: await stage.world.names(), places: await stage.world.places() };
}

describe('S-1: «Отменить» while the contracts are written does not keep X from coming back', () => {
  const ACTS: Record<string, (stage: Stage) => void> = {
    undone: undo,
    'undone and done again': (stage) => {
      undo(stage);
      redo(stage);
    },
    'undone, and a node moved': (stage) => {
      undo(stage);
      stage.move(50);
    },
  };

  const CASES = [
    { what: 'undone', loss: 'files', isAutosaveOn: false, title: 'loaded', x: 0 },
    { what: 'undone', loss: 'whole', isAutosaveOn: false, title: 'loaded', x: 0 },
    { what: 'undone', loss: 'files', isAutosaveOn: true, title: 'loaded', x: 0 },
    { what: 'undone', loss: 'whole', isAutosaveOn: true, title: 'loaded', x: 0 },
    { what: 'undone and done again', loss: 'files', isAutosaveOn: false, title: 't1', x: 0 },
    {
      what: 'undone, and a node moved',
      loss: 'whole',
      isAutosaveOn: false,
      title: 'loaded',
      x: 50,
    },
  ] as const;

  for (const { what, loss, isAutosaveOn, title, x } of CASES) {
    it(`${what}, ${loss} gone, autosave ${isAutosaveOn}: «${title}»`, async () => {
      const go = async (act: (stage: Stage) => void) => {
        const stage = await createRoom({ autosave: isAutosaveOn });

        stage.retitle('t1');
        const hook = atLook(stage, async () => {
          await lose(stage, loss);
          act(stage);
        });
        const told = savedAfter(stage);

        await stage.save();
        await waitUntil(() => expect(stage.status()).toBe('saved'));
        expect(hook.fired()).toBe(true);

        return { stage, told };
      };

      const { stage: scene, told } = await go(ACTS[what]!);

      // "Saved" came once, after the last write of X
      expect(told.at).toEqual([scene.storage.log.length]);
      await whole(scene, { title, x });
      const again = await reopened(scene);

      expect(again.schema).toMatchObject({ ok: true, value: { id: SCHEMA_X.id } });
      expect(again.contracts).toMatchObject({
        ok: true,
        value: { kind: 'ours', doc: { edges: { e_1: [{ title }] } } },
      });
      // The files, the entries and what the person is told are those of the same save without "Undo"
      const { stage: plain } = await go(() => {});

      expect(await lie(scene)).toEqual(await lie(plain));
      expect(shown(scene)).toEqual(shown(plain));
      expect(shown(scene).returned).toEqual(loss === 'whole' ? [SCHEMA_X.id] : []);
      await leaveQuietly(scene);
    });
  }
});

describe('S-2: Y has taken the place of X, the edit is undone', () => {
  it.each([
    ['before the look at project.json', true],
    ['right before the write of x.contracts.json', false],
  ])('%s: X lies beside it', async (_, isEarly) => {
    const run = async (isUndone: boolean) => {
      const stage = await createRoom();

      stage.retitle('t1');
      let put: Record<string, string> = {};
      const come = async () => {
        await namesake(stage.world);
        put = await stage.world.snap();

        if (isUndone) {
          undo(stage);
        }
      };

      if (isEarly) {
        atLook(stage, come);
      } else {
        stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, come);
      }

      await stage.save();
      expect(put[SCHEMA_X.file]).toBeDefined();

      return { stage, put };
    };

    const { stage: scene, put } = await run(true);

    await whole(scene, { file: 'schemas/x-2.json' });
    const now = await scene.world.snap();

    expect(now[SCHEMA_X.file]).toBe(put[SCHEMA_X.file]);

    if (isEarly) {
      expect(now[CONTRACTS_PATH_X]).toBe(put[CONTRACTS_PATH_X]);
    } else {
      expect(now[CONTRACTS_PATH_X], 'the limit Р-23').toBeUndefined();
    }

    const idY = (JSON.parse(put[SCHEMA_X.file]!) as { id: string }).id;

    expect(await scene.world.fileOf(idY)).toBe(SCHEMA_X.file);
    const { stage: plain } = await run(false);

    expect(await scene.world.names()).toEqual(await plain.world.names());
    expect(shown(scene).returned).toEqual(shown(plain).returned);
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
    const stage = await createRoom();

    await refused(stage, loss, when);
    owes(stage);
    expect(stage.open().persistence.hasRefusedContracts).toBe(false);
    await stage.leave();
    await cancelQuestion(stage);

    for (const autosave of [false, true]) {
      const { guard, close } = guardOf(stage, { isAutosaveOn: autosave });
      const closing = close();

      await waitUntil(() => expect(guard.getState()).toMatchObject({ open: true, isBusy: false }));
      guard.answer('cancel');
      await closing.done;
      expect(closing.stopped()).toBe(true);
    }

    owes(stage);
    stage.storage.mend();
    await stage.save();
    await whole(stage);
    await leaveQuietly(stage);
  });

  it.each(ROWS)('the autosave is on, %s gone, undone: %s', async (loss, when) => {
    const stage = await createRoom({ autosave: true });

    await refused(stage, loss, when);
    owes(stage);
    const question = await stage.leave();

    expect(question.error).not.toBeNull();
    await cancelQuestion(stage);
    stage.storage.mend();
    await stage.save();
    await whole(stage);
  });

  it.each(
    ROWS.flatMap((row) =>
      (['leave', 'close', 'select'] as const).map((by) => [...row, by] as const),
    ),
  )('%s gone, undone: %s; «Не сохранять» by %s writes nothing', async (loss, when, by) => {
    const stage = await createRoom();

    await refused(stage, loss, when);
    owes(stage);
    stage.storage.mend();
    const before = await stage.world.snap();
    const from = stage.storage.log.length;

    await discardBy[by](stage);
    expect(await stage.world.snap()).toEqual(before);
    expect(allWrites(stage, from)).toEqual([]);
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
    const stage = await createRoom();

    await refused(stage, loss, when);
    const told = stage.status();

    await comesBack(stage);
    const before = part(await stage.world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X]);

    stage.storage.mend();
    await stage.save();
    expect(part(await stage.world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X])).toEqual(before);
    expect(await stage.copies()).toEqual([]);
    expect(stage.status()).toBe('saved');
    // Up to here nothing is owed, so nothing is written
    expect(told, 'what the window said of the refusal').toBe('error');
  });

  it.each(LOSSES)(
    '%s gone: the sheet alone came back: the contracts of the window go beside it',
    async (loss) => {
      const stage = await createRoom();

      await refused(stage, loss, 'the contracts are written');
      await comesBack(stage, null);
      const sheet = await stage.world.get(SCHEMA_X.file);

      stage.storage.mend();
      await stage.save();
      expect(await stage.world.get(SCHEMA_X.file)).toBe(sheet);
      expect(await stage.titleOnDisk()).toBe('loaded');
      expect(stage.status()).toBe('saved');
    },
  );
});

describe('S-11: refused, the edit of the contract stands, X came back from outside with another sheet', () => {
  it.each(LOSSES)('%s gone: the sheet stays, the edited contracts lie beside it', async (loss) => {
    const stage = await createRoom();

    await refused(stage, loss, null);
    owes(stage);
    await comesBack(stage);
    const sheet = await stage.world.get(SCHEMA_X.file);

    stage.storage.mend();
    await stage.save();
    expect(await stage.world.get(SCHEMA_X.file)).toBe(sheet);
    expect(await stage.titleOnDisk()).toBe('t1');
    expect(stage.status()).toBe('saved');
  });
});

describe('S-12: the sheet of the cycle is written, X is erased before its contracts are', () => {
  const CASES = [
    { what: 'undone once', times: 1, loss: 'files', x: 50, title: 'loaded' },
    { what: 'undone once', times: 1, loss: 'whole', x: 50, title: 'loaded' },
    { what: 'undone twice', times: 2, loss: 'files', x: 0, title: 'loaded' },
    { what: 'undone twice', times: 2, loss: 'whole', x: 0, title: 'loaded' },
    { what: 'nothing done', times: 0, loss: 'files', x: 50, title: 't1' },
  ] as const;

  for (const { what, times, loss, x, title } of CASES) {
    it(`${what} (${times}), ${loss} gone`, async () => {
      const stage = await createRoom();

      stage.move(50);
      stage.retitle('t1');
      let sheet: number | null = null;
      // The write of the sheet looks at project.json twice
      const hook = atLook(
        stage,
        async () => {
          sheet = (await stage.nodeOnDisk()).x;
          await lose(stage, loss);

          for (let i = 0; i < times; i += 1) {
            undo(stage);
          }
        },
        3,
      );

      await stage.save();
      expect(hook.fired()).toBe(true);
      expect(sheet, 'the sheet of this cycle was written').toBe(50);
      owes(stage);
      await stage.leave();
      await cancelQuestion(stage);
      await stage.save();
      await whole(stage, { x, title });
    });
  }
});

describe('S-7: X is gone and nothing was written: it does not come back by itself', () => {
  it.each([
    [true, 'files', false],
    [true, 'whole', true],
    [false, 'whole', true],
  ] as const)('autosave %s, %s gone, edited and undone: %s', async (autosave, loss, isTouched) => {
    vi.useFakeTimers();
    const stage = await createRoom({ autosave });

    await lose(stage, loss);
    const before = await stage.world.snap();

    if (isTouched) {
      stage.retitle('t1');
      await vi.advanceTimersByTimeAsync(100);
      undo(stage);
    }

    await vi.advanceTimersByTimeAsync(3000);
    expect(stage.calls()).toEqual([]);
    expect(await stage.world.snap()).toEqual(before);
    expect(stage.status()).toBe('saved');
  });

  it('the control: an edit that stands is written by the timer', async () => {
    vi.useFakeTimers();
    const stage = await createRoom({ autosave: true });

    await lose(stage, 'files');
    stage.retitle('t1');
    await vi.advanceTimersByTimeAsync(3000);
    expect(await stage.titleOnDisk()).toBe('t1');
  });
});

describe('S-8: a write of another order finds the loss', () => {
  it.each(LOSSES)('a reversal, the contracts go first; %s gone, undone', async (loss) => {
    const stage = await createRoom();

    stage.reverse();
    const hook = atLook(stage, async () => {
      await lose(stage, loss);
      undo(stage);
    });

    await stage.save();
    expect(hook.fired()).toBe(true);
    await whole(stage);
  });

  it.each(LOSSES)(
    'the quiet write after a rename of Z; %s gone, edited and undone',
    async (loss) => {
      const stage = await createRoom();

      await takeOut(stage, [CONTRACTS_PATH_X]);
      const hook = atLook(
        stage,
        async () => {
          expect(await stage.world.fileOf(SCHEMA_X.id), 'the rename brought the entry back').toBe(
            SCHEMA_X.file,
          );
          expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
          await lose(stage, loss);
          stage.retitle('t1');
          undo(stage);
        },
        3,
      );

      expect(await stage.session.rename(SCHEMA_Z.id, 'New')).toEqual({ ok: true });
      await waitUntil(() => expect(stage.open().persistence.underWay()).toBeNull());
      expect(hook.fired()).toBe(true);
      expect(await pairAt(stage, SCHEMA_X.file)).not.toBeNull();
      await whole(stage);
    },
  );
});
