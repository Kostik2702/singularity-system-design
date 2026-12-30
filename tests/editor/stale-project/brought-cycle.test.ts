// @vitest-environment node
// SSD-798, stage B (tester), through the session: another action of the window brought the entry of X back, and the
// loaded contracts go beside it by a cycle of the writer that is of the contracts alone (FR-25, G-41, K-9). While it
// runs the user turns an edge, leaves, saves or closes the window, X goes out of the project once more, or the write is
// refused. The sheet is written only when it was asked for, or when X lost it and nobody edited it (FR-2).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { X, Z } from '@tests/storage/stale-project/support';
import { XC, edited, until } from './stage';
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
  'renames Z': (s: Stage) => s.session.rename(Z.id, 'New'),
  'removes Z': (s: Stage) => s.session.remove(Z.id),
  'creates a schema': (s: Stage) => s.session.create('New'),
};

type Act = keyof typeof ACTS;
const acts = Object.keys(ACTS) as Act[];

/** After the action wrote project.json with X, another program takes X out with its x.json; its contracts stay. */
const loseAgain = (s: Stage) =>
  s.st.before('writeText', MANIFEST, 1, () =>
    s.st.before('readText', MANIFEST, 1, async () => {
      await s.w.put(XC, mine('theirs'));
      await takeOut(s, [X.file]);
    }),
  );
const prepare = (s: Stage, outcome: Outcome) => {
  if (outcome === 'refused') {
    s.st.break('writeText', XC);
  }

  if (outcome === 'lost again') {
    loseAgain(s);
  }
};

const hasX = async (s: Stage) => (await s.w.fileOf(X.id)) !== undefined;
/** The rule of "saved": X is in the project, and both its files are what the window holds. */
const savedIsTrue = async (s: Stage) => {
  expect(await hasX(s)).toBe(true);
  const { schema } = s.editor();
  const sheet = await jsonAt(s, X.file);

  expect(sheet.layout.nodes.n_1.x).toBe(schema.layout.nodes.n_1!.x);
  expect(sheet.edges[0]!.from.node).toBe(schema.edges[0]!.from.node);
  expect(await jsonAt(s, XC)).toEqual(docOf(s));
};

/** The action runs, and its write of the contracts waits for `go`. */
async function running(
  outcome: Outcome,
  options: { act?: Act; autosave?: boolean; stage?: Stage } = {},
) {
  const s = options.stage ?? (await edited({ autosave: options.autosave ?? false }));

  await takeOut(s, [XC]);

  if (outcome === 'lost again') {
    loseAgain(s);
  }

  const gate = park(s, XC);
  const acting = ACTS[options.act ?? 'renames Z'](s);

  await parkedIn(gate, acting);

  return {
    s,
    acting,
    go: () => {
      if (outcome === 'refused') {
        s.st.break('writeText', XC);
      }

      gate.go();
    },
  };
}

describe('a reversal while the refused write runs is not half of one (FR-5, S-38)', () => {
  it.each(['a reversal', 'the undo of a saved one'])('%s: "Don’t save" is there', async (what) => {
    const s = await edited();

    if (what !== 'a reversal') {
      s.reverse();
      await s.save();
    }

    const { acting, go } = await running('refused', { stage: s });

    if (what === 'a reversal') {
      s.reverse();
    } else {
      s.editor().undo();
    }

    const sheet = await s.w.get(X.file);

    go();
    await acting;
    expect(await s.w.has(XC)).toBe(false);
    expect((await s.leave()).hasHalfSavedLink ?? false).toBe(false);
    s.session.answerLeave('discard');
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    expect(await s.w.get(X.file)).toBe(sheet);
  });

  it('a reversal while the write that passes runs: the disk has its half never, and both after "Save"', async () => {
    const { s, acting, go } = await running('written');
    const before = await s.w.get(X.file);

    s.reverse();
    go();
    await acting;
    expect(await s.w.get(X.file)).toBe(before);
    expect(s.open().persistence.hasUnsavedChanges()).toBe(true);
    const files = await s.pair();

    expect(files).toEqual({ from: 'n_1', responsibility: 'A' });
    await s.save();
    expect(s.status()).toBe('saved');
    await savedIsTrue(s);
    expect((await jsonAt(s, X.file)).edges[0]!.from.node).toBe('n_2');
  });
});

describe('X is taken out once more while its contracts are written (G-26, FR-2)', () => {
  it.each(acts)('the user %s: an unedited sheet goes back with them at once', async (act) => {
    const s = await edited();
    const x = s.open();
    const [doc, before] = [docOf(s), await jsonAt(s, X.file)];

    await takeOut(s, [XC]);
    loseAgain(s);
    expect(await ACTS[act](s)).toEqual({ ok: true });
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect((await jsonAt(s, X.file)).layout).toEqual(before.layout);
    expect(await jsonAt(s, XC)).toEqual(doc);
    expect(x.persistence.status).toBe('saved');
    expect(s.open() === x).toBe(act !== 'creates a schema');
  });

  it.each(acts)(
    'the user %s over an unsaved sheet: it is not written unasked, and not "saved"',
    async (act) => {
      const s = await edited();
      const x = s.open();

      s.move(40);
      await takeOut(s, [XC]);
      loseAgain(s);
      const acting = ACTS[act](s);

      if (act === 'creates a schema') {
        await until(() => expect(s.question()).not.toBeNull());
        s.session.answerLeave('discard');
      }

      expect(await acting).toEqual({ ok: true });
      // X is nowhere but in this window: it stays open, also after "Don’t save"
      expect(s.open()).toBe(x);
      expect(await s.w.has(X.file)).toBe(false);
      expect(s.status()).not.toBe('saved');
      expect(x.persistence.hasUnsavedChanges()).toBe(true);
      await s.save();
      expect(s.status()).toBe('saved');
      await savedIsTrue(s);
      expect((await s.nodeOnDisk()).x).toBe(40);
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
    const s = await edited();

    if (when === 'before') {
      s.move(40);
    }

    await takeOut(s, [XC]);
    prepare(s, outcome);
    const wrote: string[] = [];

    if (when === 'meanwhile') {
      s.st.before('writeText', XC, 1, () => s.move(40));
    }

    s.st.before('writeText', X.file, 1, () => void wrote.push('the sheet'));
    const acting = ACTS[act](s);

    if (act === 'creates a schema') {
      await until(() => expect(s.question()).not.toBeNull());
      s.session.answerLeave('discard');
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
      const s = await edited();
      const before = await s.w.get(X.file);

      await takeOut(s, [XC]);
      s.st.before('writeText', XC, 1, () => {
        s.st.break('writeText', XC);
        s.st.before('readText', MANIFEST, 1, () => s.st.mend());
      });
      s.st.before('writeText', XC, 2, () => s.move(40));
      await ACTS[act](s);
      expect(writesOf(s, XC)).toBe(2);
      expect(await jsonAt(s, XC)).toEqual(docOf(s));
      expect(s.editor().schema.layout.nodes.n_1!.x).toBe(40);
      expect(await s.w.get(X.file)).toBe(before);
      expect(s.status()).toBe('dirty');
      await s.save();
      expect(s.status()).toBe('saved');
      await savedIsTrue(s);
    },
  );
});

describe('the sheet was refused before it: the reason is shown while the sheet is unsaved (FR-6)', () => {
  const refusedSheet = async () => {
    const s = await edited();

    s.move(40);
    s.st.break('writeText', X.file);
    await s.save();
    expect(s.status()).toBe('error');
    await takeOut(s, [XC]);

    return s;
  };

  it.each(['renames Z', 'removes Z'] as const)('the user %s', async (act) => {
    const s = await refusedSheet();

    await ACTS[act](s);
    expect(await jsonAt(s, XC)).toEqual(docOf(s));
    expect(s.status()).toBe('error');
    expect(s.error()).toMatchObject({ code: 'io', path: s.w.path(X.file) });
    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect(s.error()).toBeUndefined();
    await savedIsTrue(s);
  });

  it('the edit of the sheet is undone meanwhile and the contracts are edited: the reason is not theirs', async () => {
    const s = await refusedSheet();
    const making = s.session.create('New');

    await until(() => expect(s.question()).not.toBeNull());
    s.st.before('writeText', XC, 1, () => {
      s.editor().undo();
      s.retitle('second');
    });
    s.session.answerLeave('discard');
    await making;
    // no save follows the answer: the edit of the contracts is unsaved, and nothing of it was refused
    expect(s.editor().hasUnsavedSchema).toBe(false);
    expect(await s.titleOnDisk()).toBe('loaded');
    expect(s.error()).toBeUndefined();
    expect(s.status()).toBe('dirty');
  });
});

describe('what begins while it runs waits for it, and ends', () => {
  const WAYS = {
    save: (s: Stage) => s.save(),
    saveAll: (s: Stage) => s.open().persistence.saveAll(),
    'the flush of the window': (s: Stage) => s.session.unsavedWork.flush(),
    'the unmount of the screen': (s: Stage) => {
      const { persistence } = s.open();

      s.session.dispose();

      return persistence.close();
    },
  };
  const rows = (Object.keys(WAYS) as (keyof typeof WAYS)[]).flatMap((way) =>
    (['written', 'refused', 'lost again'] as const).flatMap((outcome) =>
      [false, true].map((autosave) => [way, outcome, autosave] as const),
    ),
  );

  it.each(rows)('%s; the contracts are %s; autosave %s', async (way, outcome, autosave) => {
    const { s, acting, go } = await running(outcome, { autosave });

    s.move(40);
    let ended = false;
    const waiting = WAYS[way](s).then(() => (ended = true));

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ended).toBe(false);
    expect(writesOf(s, X.file)).toBe(0);
    go();
    await Promise.all([waiting, acting]);
    // asked for: by the user, or by the autosave that is on; never lost for the refusal of the contracts
    const asked = autosave || way === 'save' || way === 'saveAll';
    const x = (await s.w.has(X.file)) ? (await s.nodeOnDisk()).x : null;

    expect(x === 40).toBe(asked);

    if (s.status() === 'saved') {
      await savedIsTrue(s);
    }

    if (outcome === 'refused') {
      expect(await s.w.has(XC)).toBe(false);
      expect(s.status()).toBe('error');
    } else if (asked) {
      expect(s.status()).toBe('saved');
    }
  });

  it.each(['written', 'refused', 'lost again'] as const)(
    'the way out clicked meanwhile goes after it; the contracts are %s',
    async (outcome) => {
      const { s, acting, go } = await running(outcome);

      s.session.leave();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(s.onLeave).not.toHaveBeenCalled();
      expect(s.question()).toBeNull();
      go();
      await acting;

      if (outcome === 'refused') {
        await until(() => expect(s.question()).not.toBeNull());
        expect(s.question()!.hasHalfSavedLink ?? false).toBe(false);
        s.session.answerLeave('discard');
      }

      await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
      expect(await hasX(s)).toBe(true);

      if (outcome !== 'refused') {
        await savedIsTrue(s);
      }
    },
  );

  it.each(['written', 'refused', 'lost again'] as const)(
    'the window is closed meanwhile over an unsaved sheet: asked after it, "Don’t save" holds; the contracts are %s',
    async (outcome) => {
      const { s, acting, go } = await running(outcome);

      s.move(40);
      const { guard, close } = guardOf(s);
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
      expect(writesOf(s, X.file)).toBe(0);
    },
  );

  it.each([false, true])(
    'the save of the sheet runs first (refused: %s): it waits, then the contracts are there',
    async (refused) => {
      const s = await edited();

      s.move(40);
      const gate = park(s, X.file);
      const saving = s.save();

      await parkedIn(gate, saving);
      await takeOut(s, [XC]);
      const renaming = s.session.rename(Z.id, 'New');

      if (refused) {
        s.st.break('writeText', X.file);
      }

      gate.go();
      await Promise.all([saving, renaming]);
      expect(await hasX(s)).toBe(true);
      expect(await jsonAt(s, XC)).toEqual(docOf(s));
      expect(s.status() === 'saved').toBe(!refused);
      expect((await s.nodeOnDisk()).x === 40).toBe(!refused);
    },
  );
});

describe('the action ends while the session does something else', () => {
  it('the sheet is saved during the rename: one cycle after the other, and "saving" till the last write', async () => {
    const s = await edited();

    await takeOut(s, [XC]);
    const list = park(s, MANIFEST);
    const renaming = s.session.rename(Z.id, 'New');

    await parkedIn(list, renaming);
    s.move(40);
    const saving = s.save();
    const contracts = park(s, XC);

    list.go();
    await parkedIn(contracts, renaming);
    expect((await s.nodeOnDisk()).x).toBe(40);
    // a way out asked now has a write to wait for, not a question to ask
    expect(s.open().persistence.underWay()).not.toBeNull();
    expect(s.status()).toBe('saving');
    contracts.go();
    await Promise.all([renaming, saving]);
    expect(s.status()).toBe('saved');
    expect(writesOf(s, XC)).toBe(1);
    await savedIsTrue(s);
  });

  it('the screen is gone by then: nothing is written after it', async () => {
    const s = await edited();

    await takeOut(s, [XC]);
    const list = park(s, MANIFEST);
    const renaming = s.session.rename(Z.id, 'New');

    await parkedIn(list, renaming);
    s.session.dispose();
    list.go();
    await renaming;
    expect(await hasX(s)).toBe(true);
    expect(writesOf(s, XC)).toBe(0);
  });
});

describe('edits of the contracts made meanwhile', () => {
  it.each(['written', 'refused', 'lost again'] as const)(
    'are not taken for written ones; the first write is %s',
    async (outcome) => {
      const { s, acting, go } = await running(outcome);

      s.retitle('second');
      go();
      await acting;
      const there = await s.titleOnDisk();

      if (there !== 'second') {
        expect(s.status()).not.toBe('saved');
        expect(s.open().persistence.hasUnsavedChanges()).toBe(true);
      } else {
        await savedIsTrue(s);
      }

      s.st.mend();
      await s.save();
      expect(s.status()).toBe('saved');
      expect(await s.titleOnDisk()).toBe('second');
      await savedIsTrue(s);
    },
  );
});

describe('a refusal that does not pass', () => {
  it.each([false, true])(
    'the writes come to an end and so does `close`, autosave %s',
    async (autosave) => {
      const { s, acting, go } = await running('refused', { autosave });

      s.move(40);
      go();
      await acting;
      vi.useFakeTimers();
      s.move(41);
      await vi.advanceTimersByTimeAsync(5000);
      const calls = s.st.log.length;

      await vi.advanceTimersByTimeAsync(120_000);
      expect(s.st.log.length).toBe(calls);
      expect(writesOf(s, XC)).toBeLessThanOrEqual(5);
      expect(s.status()).toBe('error');
      const closing = s.open().persistence.close();

      await vi.advanceTimersByTimeAsync(5000);
      expect(await closing).toMatchObject({ ok: false });
      expect((await s.nodeOnDisk()).x === 41).toBe(autosave);
    },
  );
});

describe('contracts left unsaved by a refusal are given up by an answer only', () => {
  const WAYS = {
    'creates a schema': (s: Stage) => void s.session.create('Second'),
    'opens Z': (s: Stage) => s.session.select(Z.id),
    leaves: (s: Stage) => s.session.leave(),
  };

  it.each(
    (Object.keys(WAYS) as (keyof typeof WAYS)[]).flatMap((way) =>
      [false, true].map((autosave) => [way, autosave] as const),
    ),
  )('the user %s, autosave %s: asked first', async (way, autosave) => {
    const s = await edited({ autosave });
    const x = s.open();

    await takeOut(s, [XC]);
    s.st.break('writeText', XC);
    await s.session.rename(Z.id, 'New');
    const gone = () => s.open() !== x || s.onLeave.mock.calls.length > 0;

    // the entry goes once more, so that the creation brings it back over contracts that are unsaved already
    await s.dropEntry();
    WAYS[way](s);
    await until(() => expect(s.question()).not.toBeNull());
    expect(gone()).toBe(false);
    await cancelQuestion(s);
    expect(s.open()).toBe(x);
    expect(docOf(s)).not.toBeNull();
    WAYS[way](s);
    await until(() => expect(s.question()).not.toBeNull());
    s.session.answerLeave('discard');
    await until(() => expect(gone()).toBe(true));
  });
});
