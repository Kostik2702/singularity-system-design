// @vitest-environment node
// SSD-798, stage B (tester), through the session: another action of the window brought the entry of X back, and the
// loaded contracts go beside it by a cycle of the writer that is of the contracts alone (FR-25, G-41, K-9). While it
// runs the user turns an edge, leaves, saves or closes the window, X goes out of the project once more, or the write is
// refused. The sheet is written only when it was asked for, or when X lost it and nobody edited it (FR-2).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, edited, until } from './stage';
import type { Stage } from './stage';
import {
  MANIFEST,
  cancelQuestion,
  docOf,
  guardOf,
  jsonAt,
  mine,
  park,
  parkedIn,
  takeOut,
  writesOf,
} from './move';

afterEach(() => vi.useRealTimers());

type Outcome = 'written' | 'refused' | 'lost again';
const ACTS = {
  'renames Z': (stage: Stage) => stage.session.rename(SCHEMA_Z.id, 'New'),
  'removes Z': (stage: Stage) => stage.session.remove(SCHEMA_Z.id),
  'creates a schema': (stage: Stage) => stage.session.create('New'),
};

type Act = keyof typeof ACTS;
const acts = Object.keys(ACTS) as Act[];

/** After the action wrote project.json with X, another program takes X out with its x.json; its contracts stay. */
function loseAgain(stage: Stage) {
  stage.storage.before({ op: 'writeText', ends: MANIFEST, nth: 1 }, () =>
    stage.storage.before({ op: 'readText', ends: MANIFEST, nth: 1 }, async () => {
      await stage.world.put(CONTRACTS_PATH_X, mine('theirs'));
      await takeOut(stage, [SCHEMA_X.file]);
    }),
  );
}

function prepare(stage: Stage, outcome: Outcome) {
  if (outcome === 'refused') {
    stage.storage.break('writeText', CONTRACTS_PATH_X);
  }

  if (outcome === 'lost again') {
    loseAgain(stage);
  }
}

async function hasX(stage: Stage) {
  return (await stage.world.fileOf(SCHEMA_X.id)) !== undefined;
}

/** The rule of "saved": X is in the project, and both its files are what the window holds. */
async function savedIsTrue(stage: Stage) {
  expect(await hasX(stage)).toBe(true);
  const { schema } = stage.editor();
  const sheet = await jsonAt(stage, SCHEMA_X.file);

  expect(sheet.layout.nodes.n_1.x).toBe(schema.layout.nodes.n_1!.x);
  expect(sheet.edges[0]!.from.node).toBe(schema.edges[0]!.from.node);
  expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(docOf(stage));
}

/** The action runs, and its write of the contracts waits for `go`. */
async function running(
  outcome: Outcome,
  options: { act?: Act; autosave?: boolean; stage?: Stage } = {},
) {
  const stage = options.stage ?? (await edited({ autosave: options.autosave ?? false }));

  await takeOut(stage, [CONTRACTS_PATH_X]);

  if (outcome === 'lost again') {
    loseAgain(stage);
  }

  const gate = park(stage, CONTRACTS_PATH_X);
  const acting = ACTS[options.act ?? 'renames Z'](stage);

  await parkedIn(gate, acting);

  return {
    stage,
    acting,
    go: () => {
      if (outcome === 'refused') {
        stage.storage.break('writeText', CONTRACTS_PATH_X);
      }

      gate.go();
    },
  };
}

describe('a reversal while the refused write runs is not half of one (FR-5, S-38)', () => {
  it.each(['a reversal', 'the undo of a saved one'])('%s: "Don’t save" is there', async (what) => {
    const stage = await edited();

    if (what !== 'a reversal') {
      stage.reverse();
      await stage.save();
    }

    const { acting, go } = await running('refused', { stage });

    if (what === 'a reversal') {
      stage.reverse();
    } else {
      stage.editor().undo();
    }

    const sheet = await stage.world.get(SCHEMA_X.file);

    go();
    await acting;
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
    expect((await stage.leave()).hasHalfSavedLink ?? false).toBe(false);
    stage.session.answerLeave('discard');
    await until(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
    expect(await stage.world.get(SCHEMA_X.file)).toBe(sheet);
  });

  it('a reversal while the write that passes runs: the disk has its half never, and both after "Save"', async () => {
    const { stage, acting, go } = await running('written');
    const before = await stage.world.get(SCHEMA_X.file);

    stage.reverse();
    go();
    await acting;
    expect(await stage.world.get(SCHEMA_X.file)).toBe(before);
    expect(stage.open().persistence.hasUnsavedChanges()).toBe(true);
    const files = await stage.pair();

    expect(files).toEqual({ from: 'n_1', responsibility: 'A' });
    await stage.save();
    expect(stage.status()).toBe('saved');
    await savedIsTrue(stage);
    expect((await jsonAt(stage, SCHEMA_X.file)).edges[0]!.from.node).toBe('n_2');
  });
});

describe('X is taken out once more while its contracts are written (G-26, FR-2)', () => {
  it.each(acts)('the user %s: an unedited sheet goes back with them at once', async (act) => {
    const stage = await edited();
    const opened = stage.open();
    const [doc, before] = [docOf(stage), await jsonAt(stage, SCHEMA_X.file)];

    await takeOut(stage, [CONTRACTS_PATH_X]);
    loseAgain(stage);
    expect(await ACTS[act](stage)).toEqual({ ok: true });
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect((await jsonAt(stage, SCHEMA_X.file)).layout).toEqual(before.layout);
    expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(doc);
    expect(opened.persistence.status).toBe('saved');
    expect(stage.open() === opened).toBe(act !== 'creates a schema');
  });

  it.each(acts)(
    'the user %s over an unsaved sheet: it is not written unasked, and not "saved"',
    async (act) => {
      const stage = await edited();
      const opened = stage.open();

      stage.move(40);
      await takeOut(stage, [CONTRACTS_PATH_X]);
      loseAgain(stage);
      const acting = ACTS[act](stage);

      if (act === 'creates a schema') {
        await until(() => expect(stage.question()).not.toBeNull());
        stage.session.answerLeave('discard');
      }

      expect(await acting).toEqual({ ok: true });
      // X is nowhere but in this window: it stays open, also after "Don’t save"
      expect(stage.open()).toBe(opened);
      expect(await stage.world.has(SCHEMA_X.file)).toBe(false);
      expect(stage.status()).not.toBe('saved');
      expect(opened.persistence.hasUnsavedChanges()).toBe(true);
      await stage.save();
      expect(stage.status()).toBe('saved');
      await savedIsTrue(stage);
      expect((await stage.nodeOnDisk()).x).toBe(40);
    },
  );
});

describe('an unsaved sheet is not written by it, autosave off', () => {
  it.each(
    acts.flatMap((act) =>
      (['written', 'refused', 'lost again'] as const).flatMap((outcome) =>
        // an edit made while a schema is created goes with X when the new one opens: SSD-876
        (act === 'creates a schema' ? ['before'] : ['before', 'meanwhile']).map(
          (when) => [act, outcome, when] as const,
        ),
      ),
    ),
  )('the user %s, the contracts are %s, the sheet is edited %s', async (act, outcome, when) => {
    const stage = await edited();

    if (when === 'before') {
      stage.move(40);
    }

    await takeOut(stage, [CONTRACTS_PATH_X]);
    prepare(stage, outcome);
    const wrote: string[] = [];

    if (when === 'meanwhile') {
      stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, () =>
        stage.move(40),
      );
    }

    stage.storage.before({ op: 'writeText', ends: SCHEMA_X.file, nth: 1 }, () => {
      wrote.push('the sheet');
    });
    const acting = ACTS[act](stage);

    if (act === 'creates a schema') {
      await until(() => expect(stage.question()).not.toBeNull());
      stage.session.answerLeave('discard');
    }

    await acting;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(wrote).toEqual([]);
  });
});

describe('the write is refused once and repeated', () => {
  it.each(['renames Z', 'removes Z'] as const)(
    'the user %s, the sheet is edited during the repeat: it is not written unasked (K-9)',
    async (act) => {
      const stage = await edited();
      const before = await stage.world.get(SCHEMA_X.file);

      await takeOut(stage, [CONTRACTS_PATH_X]);
      stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, () => {
        stage.storage.break('writeText', CONTRACTS_PATH_X);
        stage.storage.before({ op: 'readText', ends: MANIFEST, nth: 1 }, () =>
          stage.storage.mend(),
        );
      });
      stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 2 }, () =>
        stage.move(40),
      );
      await ACTS[act](stage);
      expect(writesOf(stage, CONTRACTS_PATH_X)).toBe(2);
      expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(docOf(stage));
      expect(stage.editor().schema.layout.nodes.n_1!.x).toBe(40);
      expect(await stage.world.get(SCHEMA_X.file)).toBe(before);
      expect(stage.status()).toBe('dirty');
      await stage.save();
      expect(stage.status()).toBe('saved');
      await savedIsTrue(stage);
    },
  );
});

describe('the sheet was refused before it: the reason is shown while the sheet is unsaved (FR-6)', () => {
  const refusedSheet = async () => {
    const stage = await edited();

    stage.move(40);
    stage.storage.break('writeText', SCHEMA_X.file);
    await stage.save();
    expect(stage.status()).toBe('error');
    await takeOut(stage, [CONTRACTS_PATH_X]);

    return stage;
  };

  it.each(['renames Z', 'removes Z'] as const)('the user %s', async (act) => {
    const stage = await refusedSheet();

    await ACTS[act](stage);
    expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(docOf(stage));
    expect(stage.status()).toBe('error');
    expect(stage.error()).toMatchObject({ code: 'io', path: stage.world.path(SCHEMA_X.file) });
    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(stage.error()).toBeUndefined();
    await savedIsTrue(stage);
  });

  it('the edit of the sheet is undone meanwhile and the contracts are edited: the reason is not theirs', async () => {
    const stage = await refusedSheet();
    const making = stage.session.create('New');

    await until(() => expect(stage.question()).not.toBeNull());
    stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, () => {
      stage.editor().undo();
      stage.retitle('second');
    });
    stage.session.answerLeave('discard');
    await making;
    // no save follows the answer: the edit of the contracts is unsaved, and nothing of it was refused
    expect(stage.editor().hasUnsavedSchema).toBe(false);
    expect(await stage.titleOnDisk()).toBe('loaded');
    expect(stage.error()).toBeUndefined();
    expect(stage.status()).toBe('dirty');
  });
});

describe('what begins while it runs waits for it, and ends', () => {
  const WAYS = {
    save: (stage: Stage) => stage.save(),
    saveAll: (stage: Stage) => stage.open().persistence.saveAll(),
    'the flush of the window': (stage: Stage) => stage.session.unsavedWork.flush(),
    'the unmount of the screen': (stage: Stage) => {
      const { persistence } = stage.open();

      stage.session.dispose();

      return persistence.close();
    },
  };
  const rows = (Object.keys(WAYS) as (keyof typeof WAYS)[]).flatMap((way) =>
    (['written', 'refused', 'lost again'] as const).flatMap((outcome) =>
      [false, true].map((autosave) => [way, outcome, autosave] as const),
    ),
  );

  it.each(rows)('%s; the contracts are %s; autosave %s', async (way, outcome, autosave) => {
    const { stage, acting, go } = await running(outcome, { autosave });

    stage.move(40);
    let ended = false;
    const waiting = WAYS[way](stage).then(() => {
      ended = true;

      return ended;
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ended).toBe(false);
    expect(writesOf(stage, SCHEMA_X.file)).toBe(0);
    go();
    await Promise.all([waiting, acting]);
    // asked for: by the user, or by the autosave that is on; never lost for the refusal of the contracts
    const asked = autosave || way === 'save' || way === 'saveAll';
    const x = (await stage.world.has(SCHEMA_X.file)) ? (await stage.nodeOnDisk()).x : null;

    expect(x === 40).toBe(asked);

    if (stage.status() === 'saved') {
      await savedIsTrue(stage);
    }

    if (outcome === 'refused') {
      expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
      expect(stage.status()).toBe('error');
    } else if (asked) {
      expect(stage.status()).toBe('saved');
    }
  });

  it.each(['written', 'refused', 'lost again'] as const)(
    'the way out clicked meanwhile goes after it; the contracts are %s',
    async (outcome) => {
      const { stage, acting, go } = await running(outcome);

      stage.session.leave();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(stage.onLeave).not.toHaveBeenCalled();
      expect(stage.question()).toBeNull();
      go();
      await acting;

      if (outcome === 'refused') {
        await until(() => expect(stage.question()).not.toBeNull());
        expect(stage.question()!.hasHalfSavedLink ?? false).toBe(false);
        stage.session.answerLeave('discard');
      }

      await until(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
      expect(await hasX(stage)).toBe(true);

      if (outcome !== 'refused') {
        await savedIsTrue(stage);
      }
    },
  );

  it.each(['written', 'refused', 'lost again'] as const)(
    'the window is closed meanwhile over an unsaved sheet: asked after it, "Don’t save" holds; the contracts are %s',
    async (outcome) => {
      const { stage, acting, go } = await running(outcome);

      stage.move(40);
      const { guard, close } = guardOf(stage);
      const closing = close();

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(guard.getState().open).toBe(false);
      go();
      await acting;
      await until(() => expect(guard.getState().open).toBe(true));
      expect(guard.getState().hasHalfSavedLink ?? false).toBe(false);
      guard.answer('discard');
      await closing.done;
      expect(closing.stopped()).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(writesOf(stage, SCHEMA_X.file)).toBe(0);
    },
  );

  it.each([false, true])(
    'the save of the sheet runs first (refused: %s): it waits, then the contracts are there',
    async (refused) => {
      const stage = await edited();

      stage.move(40);
      const gate = park(stage, SCHEMA_X.file);
      const saving = stage.save();

      await parkedIn(gate, saving);
      await takeOut(stage, [CONTRACTS_PATH_X]);
      const renaming = stage.session.rename(SCHEMA_Z.id, 'New');

      if (refused) {
        stage.storage.break('writeText', SCHEMA_X.file);
      }

      gate.go();
      await Promise.all([saving, renaming]);
      expect(await hasX(stage)).toBe(true);
      expect(await jsonAt(stage, CONTRACTS_PATH_X)).toEqual(docOf(stage));
      expect(stage.status() === 'saved').toBe(!refused);
      expect((await stage.nodeOnDisk()).x === 40).toBe(!refused);
    },
  );
});

describe('the action ends while the session does something else', () => {
  it('the sheet is saved during the rename: one cycle after the other, and "saving" till the last write', async () => {
    const stage = await edited();

    await takeOut(stage, [CONTRACTS_PATH_X]);
    const list = park(stage, MANIFEST);
    const renaming = stage.session.rename(SCHEMA_Z.id, 'New');

    await parkedIn(list, renaming);
    stage.move(40);
    const saving = stage.save();
    const contracts = park(stage, CONTRACTS_PATH_X);

    list.go();
    await parkedIn(contracts, renaming);
    expect((await stage.nodeOnDisk()).x).toBe(40);
    // a way out asked now has a write to wait for, not a question to ask
    expect(stage.open().persistence.underWay()).not.toBeNull();
    expect(stage.status()).toBe('saving');
    contracts.go();
    await Promise.all([renaming, saving]);
    expect(stage.status()).toBe('saved');
    expect(writesOf(stage, CONTRACTS_PATH_X)).toBe(1);
    await savedIsTrue(stage);
  });

  it('the screen is gone by then: nothing is written after it', async () => {
    const stage = await edited();

    await takeOut(stage, [CONTRACTS_PATH_X]);
    const list = park(stage, MANIFEST);
    const renaming = stage.session.rename(SCHEMA_Z.id, 'New');

    await parkedIn(list, renaming);
    stage.session.dispose();
    list.go();
    await renaming;
    expect(await hasX(stage)).toBe(true);
    expect(writesOf(stage, CONTRACTS_PATH_X)).toBe(0);
  });
});

describe('edits of the contracts made meanwhile', () => {
  it.each(['written', 'refused', 'lost again'] as const)(
    'are not taken for written ones; the first write is %s',
    async (outcome) => {
      const { stage, acting, go } = await running(outcome);

      stage.retitle('second');
      go();
      await acting;
      const there = await stage.titleOnDisk();

      if (there !== 'second') {
        expect(stage.status()).not.toBe('saved');
        expect(stage.open().persistence.hasUnsavedChanges()).toBe(true);
      } else {
        await savedIsTrue(stage);
      }

      stage.storage.mend();
      await stage.save();
      expect(stage.status()).toBe('saved');
      expect(await stage.titleOnDisk()).toBe('second');
      await savedIsTrue(stage);
    },
  );
});

describe('a refusal that does not pass', () => {
  it.each([false, true])(
    'the writes come to an end and so does `close`, autosave %s',
    async (autosave) => {
      const { stage, acting, go } = await running('refused', { autosave });

      stage.move(40);
      go();
      await acting;
      vi.useFakeTimers();
      stage.move(41);
      await vi.advanceTimersByTimeAsync(5000);
      const calls = stage.storage.log.length;

      await vi.advanceTimersByTimeAsync(120_000);
      expect(stage.storage.log.length).toBe(calls);
      expect(writesOf(stage, CONTRACTS_PATH_X)).toBeLessThanOrEqual(5);
      expect(stage.status()).toBe('error');
      const closing = stage.open().persistence.close();

      await vi.advanceTimersByTimeAsync(5000);
      expect(await closing).toMatchObject({ ok: false });
      expect((await stage.nodeOnDisk()).x === 41).toBe(autosave);
    },
  );
});

describe('contracts left unsaved by a refusal are given up by an answer only', () => {
  const WAYS = {
    'creates a schema': (stage: Stage) => {
      void stage.session.create('Second');
    },
    'opens Z': (stage: Stage) => stage.session.select(SCHEMA_Z.id),
    leaves: (stage: Stage) => stage.session.leave(),
  };

  it.each(
    (Object.keys(WAYS) as (keyof typeof WAYS)[]).flatMap((way) =>
      [false, true].map((autosave) => [way, autosave] as const),
    ),
  )('the user %s, autosave %s: asked first', async (way, autosave) => {
    const stage = await edited({ autosave });
    const opened = stage.open();

    await takeOut(stage, [CONTRACTS_PATH_X]);
    stage.storage.break('writeText', CONTRACTS_PATH_X);
    await stage.session.rename(SCHEMA_Z.id, 'New');
    const gone = () => stage.open() !== opened || stage.onLeave.mock.calls.length > 0;

    // the entry goes once more, so that the creation brings it back over contracts that are unsaved already
    await stage.dropEntry();
    WAYS[way](stage);
    await until(() => expect(stage.question()).not.toBeNull());
    expect(gone()).toBe(false);
    await cancelQuestion(stage);
    expect(stage.open()).toBe(opened);
    expect(docOf(stage)).not.toBeNull();
    WAYS[way](stage);
    await until(() => expect(stage.question()).not.toBeNull());
    stage.session.answerLeave('discard');
    await until(() => expect(gone()).toBe(true));
  });
});
