// @vitest-environment node
// SSD-931 (tester), S-1 to S-3, S-6 and S-8 to S-12: another program took the record of X out of project.json and erased
// its contracts, the person edited a contract, an action that does not save X brought the record back, and the edit was
// undone. The contracts of the window stay unsaved until a write of them passes; the disk alone says what lies there.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { contractsFileOf } from '@/storage/projects';
import { namesake } from '@tests/storage/stale-project/support';
import {
  allWrites,
  cancelQuestion,
  discardBy,
  docOf,
  guardOf,
  jsonAt,
  pairAt,
  park,
  parkedIn,
  FORWARD,
  REVERSED,
} from './move';
import { stage, until } from './stage';
import {
  ACTIONS,
  LIES,
  MANIFEST,
  X,
  XC,
  Z,
  copied,
  lay,
  lies,
  mine,
  ofContracts,
  redo,
  returned,
  sleep,
  takeOut,
  three,
  titleInWindow,
  told,
  undo,
  undone,
  waits,
} from './undone';
import type { Options, Stage } from './undone';

afterEach(() => vi.useRealTimers());

/** The project opened anew shows these contracts. */
async function opensWith(s: Stage, title: string) {
  const { reopened } = await import('./move');
  const { contracts } = await reopened(s);

  expect(JSON.stringify(contracts)).toContain(`"title":"${title}"`);
}

/** The action stands at the write of project.json while the person does `meanwhile`. */
async function during(s: Stage, act: () => Promise<unknown>, meanwhile: () => void) {
  const gate = park(s, MANIFEST);
  const done = act();

  await parkedIn(gate, done);
  meanwhile();
  gate.go();
  await done;
}

describe('S-1 "Undo" after the record came back: unsaved, and the save puts the contracts there', () => {
  const WAYS: Record<string, (s: Stage) => Promise<unknown>> = {
    ...Object.fromEntries(
      Object.entries(ACTIONS).map(([name, act]) => [
        `edited, then ${name}`,
        async (s: Stage) => {
          s.retitle('t1');
          await act(s);
        },
      ]),
    ),
    'edited while X is being renamed': (s) =>
      during(
        s,
        () => s.session.rename(X.id, 'New'),
        () => s.retitle('t1'),
      ),
    'edited while a schema is being created': (s) =>
      during(
        s,
        () => s.session.create('New'),
        () => s.retitle('t1'),
      ),
  };

  it.each(Object.keys(WAYS))('%s', async (way) => {
    const s = await three();

    await takeOut(s, [XC]);
    await WAYS[way]!(s);
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    undo(s);
    await waits(s);
    await s.save();
    await lies(s);
    await opensWith(s, 'loaded');
  });
});

describe('S-2 the edit is undone earlier, or redone', () => {
  it('undone before the action: the contracts lie there with it', async () => {
    const s = await three();

    await takeOut(s, [XC]);
    s.retitle('t1');
    undo(s);
    await ACTIONS['renames X']!(s);
    await lies(s);
  });
  it('undone before project.json is written: the same', async () => {
    const s = await three();

    await takeOut(s, [XC]);
    s.retitle('t1');
    await during(
      s,
      () => ACTIONS['renames X']!(s),
      () => undo(s),
    );
    await lies(s);
  });
  it('undone, redone, undone after it: unsaved until the save', async () => {
    const s = await undone();

    redo(s);
    expect(s.status()).toBe('dirty');
    undo(s);
    await waits(s);
    await s.save();
    await lies(s);
  });
});

describe('S-3 the autosave puts them there', () => {
  it('on: within 1.2 s of the undoing, and then nothing more', async () => {
    vi.useFakeTimers();
    const s = await undone({ autosave: true });

    await sleep(1200);
    expect(s.status()).toBe('saved');
    expect(await s.titleOnDisk()).toBe('loaded');
    const from = s.st.log.length;

    await sleep(2000);
    expect(s.calls(from)).toEqual([]);
    await lies(s);
  });
  it('turned on a second later: with the next edit', async () => {
    vi.useFakeTimers();
    const options: Options = { autosave: false };
    const s = await undone(options);

    await sleep(1000);
    options.autosave = true;
    s.move(40);
    await sleep(1200);
    expect(s.status()).toBe('saved');
    expect((await s.nodeOnDisk()).x).toBe(40);
    const from = s.st.log.length;

    await sleep(2000);
    expect(s.calls(from)).toEqual([]);
    await lies(s);
  });
});

describe('S-6 a write is refused', () => {
  const refusedAt = (s: Stage) => s.st.break('writeText', XC);

  it.each<[string, string, string, readonly string[], (s: Stage) => Promise<unknown>]>([
    [
      'nothing',
      'Ctrl+S, "Undo"',
      'there',
      [],
      async (s) => (refusedAt(s), await s.save(), undo(s)),
    ],
    [
      'theirs',
      'Ctrl+S, "Undo"',
      'there',
      [mine('theirs')],
      async (s) => (refusedAt(s), await s.save(), undo(s)),
    ],
    [
      'theirs',
      '"Undo", Ctrl+S, Ctrl+S',
      'there',
      [mine('theirs')],
      async (s) => (undo(s), refusedAt(s), await s.save(), await s.save()),
    ],
  ])('%s at the path, %s: the repeat puts them %s', async (lie, _order, _there, copies, go) => {
    const s = await returned();

    await lay(s, lie === 'theirs' ? mine('theirs') : null);
    const notices = told(s);

    await go(s);
    expect(s.status()).toBe('error');
    expect((await s.leave()).hasHalfSavedLink ?? false).toBe(false);
    await cancelQuestion(s);
    s.st.mend();
    await s.save();
    await lies(s, 'loaded', copies);
    expect(notices).toHaveLength(copies.length);
  });

  it.each(Object.keys(LIES).filter((lie) => ['nothing', 'other contracts of X'].includes(lie)))(
    'project.json alone is refused, %s at the path: the file is there once, the repeat makes no copy more',
    async (lie) => {
      const s = await undone();
      const content = LIES[lie]!('');

      await lay(s, content);
      s.st.break('writeText', MANIFEST);
      await s.save();
      expect(s.status()).toBe('error');
      expect(await s.titleOnDisk()).toBe('loaded');
      s.st.mend();
      await s.save();
      await lies(s, 'loaded', content === null ? [] : [content]);
    },
  );

  it('project.json alone is refused, X goes again and other contracts come: they get a copy', async () => {
    const s = await undone();

    s.st.break('writeText', MANIFEST);
    await s.save();
    s.st.mend();
    await s.dropEntry();
    await s.w.put(XC, mine('theirs'));
    await ACTIONS['renames Z']!(s);
    expect(s.status()).toBe('error');
    await s.save();
    await lies(s, 'loaded', [mine('theirs')]);
  });
});

describe('S-7 the edit stands: the action asks nothing of the contracts, the save writes them as before', () => {
  it.each([
    ['there', 'renames X'],
    ['there', 'deletes D'],
    ['erased', 'renames Z'],
  ])('the contracts are %s, the person %s', async (where, act) => {
    const s = await three();

    await takeOut(s, where === 'erased' ? [XC] : []);
    s.retitle('t1');
    const notices = told(s);
    const from = s.st.log.length;

    await ACTIONS[act]!(s);
    expect(ofContracts(s, from)).toEqual([]);
    expect(s.status()).toBe('dirty');
    await s.save();
    await lies(s, 't1');
    expect(notices).toEqual([]);
  });
});

describe('S-8 a document without contracts', () => {
  const remove = (s: Stage) =>
    s.dispatch({ type: 'removeContract', edgeId: 'e_1', contractId: 'c_1' });

  it.each(['nothing', 'other contracts of X'])(
    'empty after "Undo", %s at the path: nothing is written, nothing touched',
    async (lie) => {
      const s = await three();
      const contract = docOf(s)!.edges.e_1![0]!;

      remove(s);
      await s.save();
      const content = LIES[lie]!('');

      await s.dropEntry();
      await lay(s, content);
      s.dispatch({ type: 'addContract', edgeId: 'e_1', contract: { ...contract, id: 'c_9' } });
      await ACTIONS['renames X']!(s);
      undo(s);
      expect(s.status()).toBe('dirty');
      await s.save();
      expect(s.status()).toBe('saved');
      expect((await s.w.has(XC)) ? await s.w.get(XC) : null).toBe(content);
      expect(await s.copies()).toEqual([]);
    },
  );
  it.each(['nothing', 'the same'])(
    'all were deleted, %s at the path: that is written',
    async (lie) => {
      const s = await three();

      await s.dropEntry();
      await lay(s, LIES[lie]!(await s.w.get(XC)));
      remove(s);
      await ACTIONS['renames X']!(s);
      expect(s.status()).toBe('dirty');
      await s.save();
      expect(s.status()).toBe('saved');
      expect((await jsonAt(s, XC)).edges).toEqual({});
      expect(await s.copies()).toEqual([]);
    },
  );
});

describe('S-9 an edge is reversed, nothing is saved, and the record comes back', () => {
  it.each([true, false])('undone: %s', async (back) => {
    const s = await three();

    await takeOut(s, [XC]);
    s.reverse();
    await ACTIONS['renames X']!(s);

    if (back) {
      undo(s);
    }

    expect(s.status()).toBe('dirty');
    expect(s.editor().hasHalfSavedLink).toBe(false);
    expect((await s.leave()).hasHalfSavedLink ?? false).toBe(false);
    await cancelQuestion(s);
    const from = s.st.log.length;

    await s.save();
    expect(s.status()).toBe('saved');
    expect(allWrites(s, from)).toEqual(
      (back ? [XC, MANIFEST] : [XC, MANIFEST, X.file, MANIFEST]).map((f) => `writeText ${f}`),
    );
    expect(await pairAt(s, X.file)).toEqual(back ? FORWARD : REVERSED);
  });
  it('undone, refused, and X goes again: still no half of a reversal, "Don’t save" lets out', async () => {
    const s = await three();

    await takeOut(s, [XC]);
    s.reverse();
    await ACTIONS['renames X']!(s);
    undo(s);
    s.st.break('writeText', XC);
    await s.save();
    await s.dropEntry();
    s.move(40);
    await s.save();
    expect(s.status()).toBe('error');
    expect(s.editor().hasHalfSavedLink).toBe(false);
    await discardBy.leave(s);
    expect(await s.w.has(XC)).toBe(false);
  });
});

describe('S-10 a way out instead of the save', () => {
  it('for the projects, "Save"', async () => {
    const s = await undone();

    await s.leave();
    s.session.answerLeave('save');
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    expect(await s.titleOnDisk()).toBe('loaded');
    await opensWith(s, 'loaded');
  });
  it('for the projects, "Don’t save": X stays, without contracts', async () => {
    const s = await undone();
    const before = await s.w.snap();

    await discardBy.leave(s);
    expect(await s.w.snap()).toEqual(before);
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.w.has(X.file)).toBe(true);
    expect(await s.w.has(XC)).toBe(false);
  });
  it('to Z, "Save"; back in X the contracts are there and nothing is unsaved', async () => {
    const s = await undone();

    s.session.select(Z.id);
    await until(() => expect(s.question()).not.toBeNull());
    s.session.answerLeave('save');
    await until(() => expect(s.open().schemaId).toBe(Z.id));
    expect(await s.titleOnDisk()).toBe('loaded');
    // the mark was of X: Z has nothing to save
    expect(s.status()).toBe('saved');
    const from = s.st.log.length;

    await s.save();
    expect(ofContracts(s, from)).toEqual([]);
    s.session.select(X.id);
    await until(() => expect(s.open().schemaId).toBe(X.id));
    await s.open().contracts.enter();
    expect(titleInWindow(s)).toBe('loaded');
    expect(s.status()).toBe('saved');
    s.retitle('t2');
    undo(s);
    expect(s.status()).toBe('saved');
  });
  it('to Z, "Don’t save": back in X nothing is unsaved', async () => {
    const s = await undone();

    await discardBy.select(s);
    expect(await s.w.has(XC)).toBe(false);
    s.session.select(X.id);
    await until(() => expect(s.open().schemaId).toBe(X.id));
    expect(s.status()).toBe('saved');
  });
  it.each(['save', 'discard'] as const)(
    'the window is closed, the answer is %s',
    async (answer) => {
      const s = await undone();
      const { guard, close } = guardOf(s);
      const closing = close();

      await until(() => expect(guard.getState().open).toBe(true));
      expect(guard.getState().hasHalfSavedLink ?? false).toBe(false);
      guard.answer(answer);
      await closing.done;
      expect(closing.stopped()).toBe(false);
      expect(await s.titleOnDisk()).toBe(answer === 'save' ? 'loaded' : null);
    },
  );
  it('the window is closed at once with the autosave on: no question, the contracts are there', async () => {
    const s = await undone({ autosave: true });
    const { guard, close } = guardOf(s, true);
    let asked = false;

    guard.subscribe(() => (asked ||= guard.getState().open));
    const closing = close();

    await closing.done;
    expect(asked).toBe(false);
    expect(closing.stopped()).toBe(false);
    expect(await s.titleOnDisk()).toBe('loaded');
  });
});

describe('S-11 the view of the contracts is left', () => {
  it('before "Undo": the document stays until it is saved, then it goes and is read again', async () => {
    const s = await returned();

    s.open().contracts.leave();
    undo(s);
    await waits(s);
    await s.save();
    await lies(s);
    await s.open().contracts.enter();
    expect(titleInWindow(s)).toBe('loaded');
    expect(s.status()).toBe('saved');
    s.retitle('t2');
    undo(s);
    expect(s.status()).toBe('saved');
  });
  it('it was never opened: nothing is held and nothing read', async () => {
    const s = await stage();

    await takeOut(s, [XC]);
    const from = s.st.log.length;

    await ACTIONS['renames X']!(s);
    expect(s.status()).toBe('saved');
    expect(ofContracts(s, from)).toEqual([]);
  });
});

describe('S-12 no schema was lost', () => {
  it('Z is renamed over an edit that is undone: the calls of a rename, "saved", and no call more', async () => {
    const s = await three();

    s.retitle('t1');
    const from = s.st.log.length;

    await ACTIONS['renames Z']!(s);
    undo(s);
    expect(s.calls(from)).toEqual([
      'readBytes schemas/z.json',
      'readText project.json',
      'writeText schemas/z.json',
      'readText project.json',
      'writeText project.json',
    ]);
    await lies(s);
  });
  it('X came back over an unsaved edit: the action asks for no more than with the contracts not loaded', async () => {
    const calls = async (make: () => Promise<Stage>) => {
      const s = await make();

      await takeOut(s, [XC]);
      const from = s.st.log.length;

      await ACTIONS['renames Z']!(s);

      return s.calls(from);
    };

    const bare = await calls(() => stage({ seeds: undefined }));
    const edit = async () => {
      const s = await three({ seeds: undefined });

      s.retitle('t1');

      return s;
    };

    expect((await calls(edit)).filter((c) => !c.includes('/d.'))).toEqual(
      bare.filter((c) => !c.includes('/d.')),
    );
  });
});

describe('the mark ends with the write, and moves with X', () => {
  it.each([false, true])('X got the new place x-2.json, other contracts there: %s', async (lie) => {
    const s = await three();
    const sheet = await s.w.get(X.file);
    const { y } = await namesake(s.w);
    const ofY = await s.w.get(XC);

    s.retitle('t1');
    await ACTIONS['deletes D']!(s);
    await s.w.put('schemas/x-2.json', sheet);
    const C = contractsFileOf('schemas/x-2.json');

    if (lie) {
      await s.w.put(C, mine('theirs'));
    }

    expect(await ACTIONS['renames X']!(s)).toEqual({ ok: true });
    expect(await s.w.fileOf(X.id)).toBe('schemas/x-2.json');
    undo(s);
    expect(s.status()).toBe('dirty');
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.titleOnDisk(C)).toBe('loaded');
    expect(await copied(s)).toEqual(lie ? [mine('theirs')] : []);
    expect(await s.w.fileOf(y)).toBe(X.file);
    expect(await s.w.get(XC)).toBe(ofY);
  });

  it('another schema is put into the window while the contracts are written: nothing of X is left unsaved', async () => {
    const s = await undone();
    const gate = park(s, XC);
    const saving = s.save();

    await parkedIn(gate, saving);
    s.editor().replaceSchema(structuredClone(s.editor().schema));
    gate.go();
    await saving;
    expect(s.open().persistence.hasSettledContracts()).toBe(true);
    await s.open().contracts.enter();
    expect(titleInWindow(s)).toBe('loaded');
    s.retitle('t2');
    undo(s);
    expect(s.status()).toBe('saved');
  });

  it.each<[string, (s: Stage) => Promise<unknown>]>([
    ['the write passed', (s) => s.save()],
    [
      'another schema was put into the window',
      async (s) => {
        s.editor().replaceSchema(structuredClone(s.editor().schema));
        await s.w.put(XC, mine('loaded'));
        await s.open().contracts.enter();
      },
    ],
  ])(
    '%s, X is lost again and the save of the sheet brings it: the contracts come along',
    async (_label, end) => {
      const s = await undone();

      await end(s);
      expect(s.status()).toBe('saved');
      await takeOut(s, [XC]);
      s.move(40);
      await s.save();
      expect(titleInWindow(s)).toBe('loaded');
      await lies(s);
    },
  );

  it('the write passed: the next loss is an ordinary one, and an edit undone later is saved', async () => {
    const s = await undone();

    await s.save();
    await lies(s);
    s.retitle('t2');
    undo(s);
    expect(s.status()).toBe('saved');
    s.retitle('t3');
    await s.save();
    await lies(s, 't3');
    await s.dropEntry();
    await s.w.put(XC, mine('theirs'));
    await ACTIONS['renames Z']!(s);
    await lies(s, 't3', [mine('theirs')]);
  });

  it('X is deleted in the window: the contracts are not brought back', async () => {
    const s = await undone();

    await s.session.remove(X.id);
    expect(await s.w.fileOf(X.id)).toBeUndefined();
    expect((await s.w.names()).filter((n) => n.startsWith('x.'))).toEqual([]);
  });
});

describe('X is lost again with its sheet, the contracts wait', () => {
  const again = async (autosave: boolean) => {
    vi.useFakeTimers();
    const s = await undone({ autosave });

    await takeOut(s, [X.file]);
    await ACTIONS['renames Z']!(s);
    expect(await s.w.fileOf(X.id)).toBeUndefined();

    return s;
  };

  const whole = async (s: Stage) => {
    expect(s.status()).toBe('saved');
    expect(isLostBarShown(s.session.getSnapshot(), false)).toBe(false);
    await lies(s);
    await s.w.healthy();
  };

  it('autosave off: the bar stands, its button brings both files, and no window tells of it', async () => {
    const s = await again(false);

    expect(isLostBarShown(s.session.getSnapshot(), false)).toBe(true);
    s.session.saveLost();
    await sleep(50);
    await whole(s);
    expect(s.session.getSnapshot().returned).toEqual([]);
  });
  it('autosave off: a way out asks, and "Save" brings both files', async () => {
    const s = await again(false);

    s.session.leave();
    await sleep(50);
    expect(s.question()).not.toBeNull();
    s.session.answerLeave('save');
    await sleep(50);
    expect(s.onLeave).toHaveBeenCalledTimes(1);
    expect(await s.titleOnDisk()).toBe('loaded');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    await s.w.healthy();
  });
  it('autosave on: it brings both files by itself, and the window "saved separately" tells of it', async () => {
    const s = await again(true);

    await sleep(1200);
    await whole(s);
    expect(s.session.getSnapshot().returned).toEqual([X.id]);
  });
  it('autosave on, the write is refused: the button of the bar repeats it', async () => {
    const s = await again(true);

    s.st.break('writeText', X.file);
    await sleep(1200);
    expect(s.status()).toBe('error');
    expect(isLostBarShown(s.session.getSnapshot(), true)).toBe(true);
    s.st.mend();
    s.session.saveLost();
    await sleep(50);
    await whole(s);
  });
});
