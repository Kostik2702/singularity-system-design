// @vitest-environment node
// Another program took the record and the contracts of X, the person edited a contract, another action brought the
// record back, and the edit was undone. The window stays unsaved until a write passes.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { contractsFileOf } from '@/storage/projects';
import { namesake } from '@tests/storage/stale-project/support';
import { advanceTime } from '@/storage/testing/tasks';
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
} from '@tests/editor/stale-project/move';
import { createStage, waitUntil } from '@tests/editor/stale-project/stage';
import {
  ACTIONS,
  LIES,
  MANIFEST,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Z,
  copied,
  lay,
  expectSavedBeside,
  mine,
  ofContracts,
  redo,
  returned,
  takeOut,
  three,
  titleInWindow,
  told,
  undo,
  undone,
  expectUndoneWaiting,
} from './undone';
import type { Options, Stage } from './undone';

afterEach(() => vi.useRealTimers());

/** The project opened anew shows these contracts. */
async function expectOpensWith(stage: Stage, title: string) {
  const { reopened } = await import('@tests/editor/stale-project/move');
  const { contracts } = await reopened(stage);

  expect(JSON.stringify(contracts)).toContain(`"title":"${title}"`);
}

/** The action stands at the write of project.json while the person does `meanwhile`. */
async function during(stage: Stage, act: () => Promise<unknown>, meanwhile: () => void) {
  const gate = park(stage, MANIFEST);
  const done = act();

  await parkedIn(gate, done);
  meanwhile();
  gate.go();
  await done;
}

describe('S-1 "Undo" after the record came back: unsaved, and the save puts the contracts there', () => {
  const WAYS: Record<string, (stage: Stage) => Promise<unknown>> = {
    ...Object.fromEntries(
      Object.entries(ACTIONS).map(([name, act]) => [
        `edited, then ${name}`,
        async (stage: Stage) => {
          stage.retitle('t1');
          await act(stage);
        },
      ]),
    ),
    'edited while X is being renamed': (stage) =>
      during(
        stage,
        () => stage.session.rename(SCHEMA_X.id, 'New'),
        () => stage.retitle('t1'),
      ),
    'edited while a schema is being created': (stage) =>
      during(
        stage,
        () => stage.session.create('New'),
        () => stage.retitle('t1'),
      ),
  };

  it.each(Object.keys(WAYS))('%s', async (way) => {
    const stage = await three();

    await takeOut(stage, [CONTRACTS_PATH_X]);
    await WAYS[way]!(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    undo(stage);
    await expectUndoneWaiting(stage);
    await stage.save();
    await expectSavedBeside(stage);
    await expectOpensWith(stage, 'loaded');
  });
});

describe('S-2 the edit is undone earlier, or redone', () => {
  it('undone before the action: the contracts lie there with it', async () => {
    const stage = await three();

    await takeOut(stage, [CONTRACTS_PATH_X]);
    stage.retitle('t1');
    undo(stage);
    await ACTIONS['renames X']!(stage);
    await expectSavedBeside(stage);
  });

  it('undone before project.json is written: the same', async () => {
    const stage = await three();

    await takeOut(stage, [CONTRACTS_PATH_X]);
    stage.retitle('t1');
    await during(
      stage,
      () => ACTIONS['renames X']!(stage),
      () => undo(stage),
    );
    await expectSavedBeside(stage);
  });

  it('undone, redone, undone after it: unsaved until the save', async () => {
    const stage = await undone();

    redo(stage);
    expect(stage.status()).toBe('dirty');
    undo(stage);
    await expectUndoneWaiting(stage);
    await stage.save();
    await expectSavedBeside(stage);
  });
});

describe('S-3 the autosave puts them there', () => {
  it('on: within 1.2 s of the undoing, and then nothing more', async () => {
    vi.useFakeTimers();
    const stage = await undone({ autosave: true });

    await advanceTime(1200);
    expect(stage.status()).toBe('saved');
    expect(await stage.titleOnDisk()).toBe('loaded');
    const from = stage.storage.log.length;

    await advanceTime(2000);
    expect(stage.calls(from)).toEqual([]);
    await expectSavedBeside(stage);
  });

  it('turned on a second later: with the next edit', async () => {
    vi.useFakeTimers();
    const options: Options = { autosave: false };
    const stage = await undone(options);

    await advanceTime(1000);
    options.autosave = true;
    stage.move(40);
    await advanceTime(1200);
    expect(stage.status()).toBe('saved');
    expect((await stage.nodeOnDisk()).x).toBe(40);
    const from = stage.storage.log.length;

    await advanceTime(2000);
    expect(stage.calls(from)).toEqual([]);
    await expectSavedBeside(stage);
  });
});

interface Repeat {
  lie: string;
  order: string;
  copies: readonly string[];
  go: (stage: Stage) => Promise<unknown>;
}

describe('S-6 a write is refused', () => {
  const refusedAt = (stage: Stage) => stage.storage.break('writeText', CONTRACTS_PATH_X);

  const REPEATS: Repeat[] = [
    {
      lie: 'nothing',
      order: 'Ctrl+S, "Undo"',
      copies: [],
      go: async (stage) => {
        refusedAt(stage);
        await stage.save();
        undo(stage);
      },
    },
    {
      lie: 'theirs',
      order: 'Ctrl+S, "Undo"',
      copies: [mine('theirs')],
      go: async (stage) => {
        refusedAt(stage);
        await stage.save();
        undo(stage);
      },
    },
    {
      lie: 'theirs',
      order: '"Undo", Ctrl+S, Ctrl+S',
      copies: [mine('theirs')],
      go: async (stage) => {
        undo(stage);
        refusedAt(stage);
        await stage.save();
        await stage.save();
      },
    },
  ];

  for (const { lie, order, copies, go } of REPEATS) {
    it(`${lie} at the path, ${order}: the repeat puts them there`, async () => {
      const stage = await returned();

      await lay(stage, lie === 'theirs' ? mine('theirs') : null);
      const notices = told(stage);

      await go(stage);
      expect(stage.status()).toBe('error');
      expect((await stage.leave()).hasHalfSavedLink ?? false).toBe(false);
      await cancelQuestion(stage);
      stage.storage.mend();
      await stage.save();
      await expectSavedBeside(stage, 'loaded', copies);
      expect(notices).toHaveLength(copies.length);
    });
  }

  it.each(Object.keys(LIES).filter((lie) => ['nothing', 'other contracts of X'].includes(lie)))(
    'project.json alone is refused, %s at the path: the file is there once, the repeat makes no copy more',
    async (lie) => {
      const stage = await undone();
      const content = LIES[lie]!('');

      await lay(stage, content);
      stage.storage.break('writeText', MANIFEST);
      await stage.save();
      expect(stage.status()).toBe('error');
      expect(await stage.titleOnDisk()).toBe('loaded');
      stage.storage.mend();
      await stage.save();
      await expectSavedBeside(stage, 'loaded', content === null ? [] : [content]);
    },
  );

  it('project.json alone is refused, X goes again and other contracts come: they get a copy', async () => {
    const stage = await undone();

    stage.storage.break('writeText', MANIFEST);
    await stage.save();
    stage.storage.mend();
    await stage.dropEntry();
    await stage.world.put(CONTRACTS_PATH_X, mine('theirs'));
    await ACTIONS['renames Z']!(stage);
    expect(stage.status()).toBe('error');
    await stage.save();
    await expectSavedBeside(stage, 'loaded', [mine('theirs')]);
  });
});

describe('S-7 the edit stands: the action asks nothing of the contracts, the save writes them as before', () => {
  it.each([
    ['there', 'renames X'],
    ['there', 'deletes D'],
    ['erased', 'renames Z'],
  ])('the contracts are %s, the person %s', async (where, act) => {
    const stage = await three();

    await takeOut(stage, where === 'erased' ? [CONTRACTS_PATH_X] : []);
    stage.retitle('t1');
    const notices = told(stage);
    const from = stage.storage.log.length;

    await ACTIONS[act]!(stage);
    expect(ofContracts(stage, from)).toEqual([]);
    expect(stage.status()).toBe('dirty');
    await stage.save();
    await expectSavedBeside(stage, 't1');
    expect(notices).toEqual([]);
  });
});

describe('S-8 a document without contracts', () => {
  const remove = (stage: Stage) =>
    stage.dispatch({ type: 'removeContract', edgeId: 'e_1', contractId: 'c_1' });

  it.each(['nothing', 'other contracts of X'])(
    'empty after "Undo", %s at the path: nothing is written, nothing touched',
    async (lie) => {
      const stage = await three();
      const contract = docOf(stage)!.edges.e_1![0]!;

      remove(stage);
      await stage.save();
      const content = LIES[lie]!('');

      await stage.dropEntry();
      await lay(stage, content);
      stage.dispatch({ type: 'addContract', edgeId: 'e_1', contract: { ...contract, id: 'c_9' } });
      await ACTIONS['renames X']!(stage);
      undo(stage);
      expect(stage.status()).toBe('dirty');
      await stage.save();
      expect(stage.status()).toBe('saved');
      const isThere = await stage.world.has(CONTRACTS_PATH_X);
      const there = isThere ? await stage.world.get(CONTRACTS_PATH_X) : null;

      expect(there).toBe(content);
      expect(await stage.copies()).toEqual([]);
    },
  );

  it.each(['nothing', 'the same'])(
    'all were deleted, %s at the path: that is written',
    async (lie) => {
      const stage = await three();

      await stage.dropEntry();
      await lay(stage, LIES[lie]!(await stage.world.get(CONTRACTS_PATH_X)));
      remove(stage);
      await ACTIONS['renames X']!(stage);
      expect(stage.status()).toBe('dirty');
      await stage.save();
      expect(stage.status()).toBe('saved');
      expect((await jsonAt(stage, CONTRACTS_PATH_X)).edges).toEqual({});
      expect(await stage.copies()).toEqual([]);
    },
  );
});

describe('S-9 an edge is reversed, nothing is saved, and the record comes back', () => {
  it.each([true, false])('undone: %s', async (isUndone) => {
    const stage = await three();

    await takeOut(stage, [CONTRACTS_PATH_X]);
    stage.reverse();
    await ACTIONS['renames X']!(stage);

    if (isUndone) {
      undo(stage);
    }

    expect(stage.status()).toBe('dirty');
    expect(stage.editor().hasHalfSavedLink).toBe(false);
    expect((await stage.leave()).hasHalfSavedLink ?? false).toBe(false);
    await cancelQuestion(stage);
    const from = stage.storage.log.length;

    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(allWrites(stage, from)).toEqual(
      (isUndone
        ? [CONTRACTS_PATH_X, MANIFEST]
        : [CONTRACTS_PATH_X, MANIFEST, SCHEMA_X.file, MANIFEST]
      ).map((file) => `writeText ${file}`),
    );
    expect(await pairAt(stage, SCHEMA_X.file)).toEqual(isUndone ? FORWARD : REVERSED);
  });

  it('undone, refused, and X goes again: still no half of a reversal, "Don’t save" lets out', async () => {
    const stage = await three();

    await takeOut(stage, [CONTRACTS_PATH_X]);
    stage.reverse();
    await ACTIONS['renames X']!(stage);
    undo(stage);
    stage.storage.break('writeText', CONTRACTS_PATH_X);
    await stage.save();
    await stage.dropEntry();
    stage.move(40);
    await stage.save();
    expect(stage.status()).toBe('error');
    expect(stage.editor().hasHalfSavedLink).toBe(false);
    await discardBy.leave(stage);
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
  });
});

describe('S-10 a way out instead of the save', () => {
  it('for the projects, "Save"', async () => {
    const stage = await undone();

    await stage.leave();
    stage.session.answerLeave('save');
    await waitUntil(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
    expect(await stage.titleOnDisk()).toBe('loaded');
    await expectOpensWith(stage, 'loaded');
  });

  it('for the projects, "Don’t save": X stays, without contracts', async () => {
    const stage = await undone();
    const before = await stage.world.snap();

    await discardBy.leave(stage);
    expect(await stage.world.snap()).toEqual(before);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.world.has(SCHEMA_X.file)).toBe(true);
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
  });

  it('to Z, "Save"; back in X the contracts are there and nothing is unsaved', async () => {
    const stage = await undone();

    stage.session.select(SCHEMA_Z.id);
    await waitUntil(() => expect(stage.question()).not.toBeNull());
    stage.session.answerLeave('save');
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_Z.id));
    expect(await stage.titleOnDisk()).toBe('loaded');
    // The mark was of X: Z has nothing to save
    expect(stage.status()).toBe('saved');
    const from = stage.storage.log.length;

    await stage.save();
    expect(ofContracts(stage, from)).toEqual([]);
    stage.session.select(SCHEMA_X.id);
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_X.id));
    await stage.open().contracts.enter();
    expect(titleInWindow(stage)).toBe('loaded');
    expect(stage.status()).toBe('saved');
    stage.retitle('t2');
    undo(stage);
    expect(stage.status()).toBe('saved');
  });

  it('to Z, "Don’t save": back in X nothing is unsaved', async () => {
    const stage = await undone();

    await discardBy.select(stage);
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
    stage.session.select(SCHEMA_X.id);
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_X.id));
    expect(stage.status()).toBe('saved');
  });

  it.each(['save', 'discard'] as const)(
    'the window is closed, the answer is %s',
    async (answer) => {
      const stage = await undone();
      const { guard, close } = guardOf(stage);
      const closing = close();

      await waitUntil(() => expect(guard.getState().open).toBe(true));
      expect(guard.getState().hasHalfSavedLink ?? false).toBe(false);
      guard.answer(answer);
      await closing.done;
      expect(closing.stopped()).toBe(false);
      expect(await stage.titleOnDisk()).toBe(answer === 'save' ? 'loaded' : null);
    },
  );

  it('the window is closed at once with the autosave on: no question, the contracts are there', async () => {
    const stage = await undone({ autosave: true });
    const { guard, close } = guardOf(stage, { isAutosaveOn: true });
    let isAsked = false;

    guard.subscribe(() => {
      isAsked ||= guard.getState().open;
    });

    const closing = close();

    await closing.done;
    expect(isAsked).toBe(false);
    expect(closing.stopped()).toBe(false);
    expect(await stage.titleOnDisk()).toBe('loaded');
  });
});

describe('S-11 the view of the contracts is left', () => {
  it('before "Undo": the document stays until it is saved, then it goes and is read again', async () => {
    const stage = await returned();

    stage.open().contracts.leave();
    undo(stage);
    await expectUndoneWaiting(stage);
    await stage.save();
    await expectSavedBeside(stage);
    await stage.open().contracts.enter();
    expect(titleInWindow(stage)).toBe('loaded');
    expect(stage.status()).toBe('saved');
    stage.retitle('t2');
    undo(stage);
    expect(stage.status()).toBe('saved');
  });

  it('it was never opened: nothing is held and nothing read', async () => {
    const stage = await createStage();

    await takeOut(stage, [CONTRACTS_PATH_X]);
    const from = stage.storage.log.length;

    await ACTIONS['renames X']!(stage);
    expect(stage.status()).toBe('saved');
    expect(ofContracts(stage, from)).toEqual([]);
  });
});

describe('S-12 no schema was lost', () => {
  it('Z is renamed over an edit that is undone: the calls of a rename, "saved", and no call more', async () => {
    const stage = await three();

    stage.retitle('t1');
    const from = stage.storage.log.length;

    await ACTIONS['renames Z']!(stage);
    undo(stage);
    expect(stage.calls(from)).toEqual([
      'readBytes schemas/z.json',
      'readText project.json',
      'writeText schemas/z.json',
      'readText project.json',
      'writeText project.json',
    ]);
    await expectSavedBeside(stage);
  });

  it('X came back over an unsaved edit: the action asks for no more than with the contracts not loaded', async () => {
    const calls = async (make: () => Promise<Stage>) => {
      const stage = await make();

      await takeOut(stage, [CONTRACTS_PATH_X]);
      const from = stage.storage.log.length;

      await ACTIONS['renames Z']!(stage);

      return stage.calls(from);
    };

    const bare = await calls(() => createStage({ seeds: undefined }));
    const edit = async () => {
      const stage = await three({ seeds: undefined });

      stage.retitle('t1');

      return stage;
    };

    expect((await calls(edit)).filter((call) => !call.includes('/d.'))).toEqual(
      bare.filter((call) => !call.includes('/d.')),
    );
  });
});

describe('the mark ends with the write, and moves with X', () => {
  it.each([false, true])(
    'X got the new place x-2.json, other contracts there: %s',
    async (isLying) => {
      const stage = await three();
      const sheet = await stage.world.get(SCHEMA_X.file);
      const { idY } = await namesake(stage.world);
      const ofY = await stage.world.get(CONTRACTS_PATH_X);

      stage.retitle('t1');
      await ACTIONS['deletes D']!(stage);
      await stage.world.put('schemas/x-2.json', sheet);
      const contractsPath = contractsFileOf('schemas/x-2.json');

      if (isLying) {
        await stage.world.put(contractsPath, mine('theirs'));
      }

      expect(await ACTIONS['renames X']!(stage)).toEqual({ ok: true });
      expect(await stage.world.fileOf(SCHEMA_X.id)).toBe('schemas/x-2.json');
      undo(stage);
      expect(stage.status()).toBe('dirty');
      await stage.save();
      expect(stage.status()).toBe('saved');
      expect(await stage.titleOnDisk(contractsPath)).toBe('loaded');
      expect(await copied(stage)).toEqual(isLying ? [mine('theirs')] : []);
      expect(await stage.world.fileOf(idY)).toBe(SCHEMA_X.file);
      expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(ofY);
    },
  );

  it('another schema is put into the window while the contracts are written: nothing of X is left unsaved', async () => {
    const stage = await undone();
    const gate = park(stage, CONTRACTS_PATH_X);
    const saving = stage.save();

    await parkedIn(gate, saving);
    stage.editor().replaceSchema(structuredClone(stage.editor().schema));
    gate.go();
    await saving;
    expect(stage.open().persistence.hasSettledContracts()).toBe(true);
    await stage.open().contracts.enter();
    expect(titleInWindow(stage)).toBe('loaded');
    stage.retitle('t2');
    undo(stage);
    expect(stage.status()).toBe('saved');
  });

  it.each<[string, (stage: Stage) => Promise<unknown>]>([
    ['the write passed', (stage) => stage.save()],
    [
      'another schema was put into the window',
      async (stage) => {
        stage.editor().replaceSchema(structuredClone(stage.editor().schema));
        await stage.world.put(CONTRACTS_PATH_X, mine('loaded'));
        await stage.open().contracts.enter();
      },
    ],
  ])(
    '%s, X is lost again and the save of the sheet brings it: the contracts come along',
    async (_label, end) => {
      const stage = await undone();

      await end(stage);
      expect(stage.status()).toBe('saved');
      await takeOut(stage, [CONTRACTS_PATH_X]);
      stage.move(40);
      await stage.save();
      expect(titleInWindow(stage)).toBe('loaded');
      await expectSavedBeside(stage);
    },
  );

  it('the write passed: the next loss is an ordinary one, and an edit undone later is saved', async () => {
    const stage = await undone();

    await stage.save();
    await expectSavedBeside(stage);
    stage.retitle('t2');
    undo(stage);
    expect(stage.status()).toBe('saved');
    stage.retitle('t3');
    await stage.save();
    await expectSavedBeside(stage, 't3');
    await stage.dropEntry();
    await stage.world.put(CONTRACTS_PATH_X, mine('theirs'));
    await ACTIONS['renames Z']!(stage);
    await expectSavedBeside(stage, 't3', [mine('theirs')]);
  });

  it('X is deleted in the window: the contracts are not brought back', async () => {
    const stage = await undone();

    await stage.session.remove(SCHEMA_X.id);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect((await stage.world.names()).filter((name) => name.startsWith('x.'))).toEqual([]);
  });
});

describe('X is lost again with its sheet, the contracts wait', () => {
  const again = async (autosave: boolean) => {
    vi.useFakeTimers();
    const stage = await undone({ autosave });

    await takeOut(stage, [SCHEMA_X.file]);
    await ACTIONS['renames Z']!(stage);
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();

    return stage;
  };

  const expectWholeWithoutBar = async (stage: Stage) => {
    expect(stage.status()).toBe('saved');
    expect(isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: false })).toBe(false);
    await expectSavedBeside(stage);
    await stage.world.healthy();
  };

  it('autosave off: the bar stands, its button brings both files, and no window tells of it', async () => {
    const stage = await again(false);

    expect(isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: false })).toBe(true);
    stage.session.saveLost();
    await advanceTime(50);
    await expectWholeWithoutBar(stage);
    expect(stage.session.getSnapshot().returned).toEqual([]);
  });

  it('autosave off: a way out asks, and "Save" brings both files', async () => {
    const stage = await again(false);

    stage.session.leave();
    await advanceTime(50);
    expect(stage.question()).not.toBeNull();
    stage.session.answerLeave('save');
    await advanceTime(50);
    expect(stage.onLeave).toHaveBeenCalledTimes(1);
    expect(await stage.titleOnDisk()).toBe('loaded');
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    await stage.world.healthy();
  });

  it('autosave on: it brings both files by itself, and the window "saved separately" tells of it', async () => {
    const stage = await again(true);

    await advanceTime(1200);
    await expectWholeWithoutBar(stage);
    expect(stage.session.getSnapshot().returned).toEqual([SCHEMA_X.id]);
  });

  it('autosave on, the write is refused: the button of the bar repeats it', async () => {
    const stage = await again(true);

    stage.storage.break('writeText', SCHEMA_X.file);
    await advanceTime(1200);
    expect(stage.status()).toBe('error');
    expect(isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: true })).toBe(true);
    stage.storage.mend();
    stage.session.saveLost();
    await advanceTime(50);
    await expectWholeWithoutBar(stage);
  });
});
