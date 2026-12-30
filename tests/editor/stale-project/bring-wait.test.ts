// @vitest-environment node
// The way to the next schema (a creation or the choice of Y) waits for the return of the lost open X.
// In the middle of it the write of X stands or is refused. The real pointer is in bring-wait-pointer.test.ts.
import { describe, expect, it } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { StorageError } from '@/storage/errors';
import {
  SCHEMA_D,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Z as fixtureY,
  comesBack,
  lose,
  createRoom,
} from './loss';
import type { Stage } from './loss';
import { MANIFEST, cancelQuestion, docOf, guardOf } from './move';
import { waitUntil } from './stage';

type Way = 'create' | 'select';
const WAYS: Way[] = ['create', 'select'];
const AUTOSAVE = [false, true];
const SHEET_PATH_N = 'schemas/n.json';

function refuse(): void {
  throw new StorageError('io', 'refused once', {});
}

/** Longer than any chain of the session over a storage in memory; no timer of the application is that short. */
function nap(ms = 60) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** X is lost and the window knows it: nothing is unsaved, the bar offers to save it. */
async function lost(autosave = false): Promise<Stage> {
  const stage = await createRoom({ autosave });

  await lose(stage, 'whole');
  await stage.session.rename(fixtureY.id, 'Y1');
  expect(stage.session.getSnapshot().removed.has(SCHEMA_X.id)).toBe(true);
  expect(isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: autosave })).toBe(true);
  expect(stage.open().persistence.hasUnsavedChanges()).toBe(false);
  stage.storage.log = [];

  return stage;
}

/** Starts the way; `act` runs right before N is written (create) or Y is read (select). */
function go(stage: Stage, way: Way, act: () => void = () => {}): { done: () => unknown } {
  let done: unknown = 'under way';

  if (way === 'create') {
    stage.storage.before({ op: 'writeText', ends: SHEET_PATH_N, nth: 1 }, act);

    void stage.session.create('N').then((result) => {
      done = result;
    });
  } else {
    stage.storage.before({ op: 'readText', ends: fixtureY.file, nth: 1 }, act);
    stage.session.select(fixtureY.id);
  }

  return { done: () => done };
}

/** The next write of the file stands until it is let go: well, or refused. */
function stand(stage: Stage, file = CONTRACTS_PATH_X) {
  let reach = () => {};
  let letGo: (ok: boolean) => void = () => {};
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const gate = new Promise<boolean>((resolve) => {
    letGo = resolve;
  });

  stage.storage.before({ op: 'writeText', ends: file, nth: 1 }, async () => {
    reach();

    const isPassed = await gate;

    if (!isPassed) {
      refuse();
    }
  });

  return { reached, pass: () => letGo(true), fail: () => letGo(false) };
}

/** In the middle of the way X is saved, and the write of its contracts stands. */
async function standing(
  stage: Stage,
  way: Way,
  save: () => void = () => {
    void stage.save();
  },
) {
  const write = stand(stage);
  const old = stage.open();
  const started = go(stage, way, save);

  await write.reached;
  await nap();

  return { write, old, done: started.done };
}

function idle(stage: Stage) {
  return waitUntil(() => expect(stage.session.getSnapshot().isBusy).toBe(false));
}

function names(stage: Stage) {
  return stage.session.getSnapshot().project.manifest.schemas.map((entry) => entry.name);
}

async function files(stage: Stage) {
  return (await stage.world.entries()).map((entry) => entry.file);
}

/** Which schema is open: X is the very session the test began with. */
function openIs(stage: Stage, old: ReturnType<Stage['open']>) {
  const now = stage.open();

  if (now === old) {
    return 'X';
  }

  return stage.session
    .getSnapshot()
    .project.manifest.schemas.find((entry) => entry.id === now.schemaId)!.file;
}

const NEXT = { create: SHEET_PATH_N, select: fixtureY.file };

/** X is in the project with its sheet and the contracts of the window. */
async function onDisk(stage: Stage, title = 'loaded') {
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
  expect(await stage.world.has(SCHEMA_X.file)).toBe(true);
  expect(await stage.titleOnDisk()).toBe(title);
}

/** X is open, its error is shown, its contracts are in the window, and nobody is asked. */
function kept(stage: Stage, old: ReturnType<Stage['open']>, title = 'loaded') {
  expect(openIs(stage, old)).toBe('X');
  expect(old.persistence.status).toBe('error');
  expect(old.persistence.failure).not.toBeNull();
  expect(old.persistence.hasUnsavedChanges()).toBe(true);
  expect(docOf(stage)!.edges.e_1![0]).toMatchObject({ title });
  expect(stage.session.getSnapshot().isSwitching ?? false).toBe(false);
}

describe('S-1 the way waits for the return and then ends', () => {
  const SAVES: [Way, boolean, string, (stage: Stage) => void][] = [
    [
      'create',
      false,
      'Ctrl+S',
      (stage) => {
        void stage.save();
      },
    ],
    ['create', true, 'the button of the bar', (stage) => stage.session.saveLost()],
    [
      'select',
      false,
      'the button of the bar, twice',
      (stage) => {
        stage.session.saveLost();
        stage.session.saveLost();
      },
    ],
    [
      'select',
      true,
      'Ctrl+S four times',
      (stage) =>
        [1, 2, 3, 4].forEach(() => {
          void stage.save();
        }),
    ],
  ];

  it.each(
    SAVES.map(
      ([way, autosave, by, save]) =>
        [`${way}, autosave ${autosave}, ${by}`, { way, autosave, save }] as const,
    ),
  )('%s', async (_name, { way, autosave, save }) => {
    const stage = await lost(autosave);
    const { write, old } = await standing(stage, way, () => save(stage));

    expect(openIs(stage, old)).toBe('X');
    expect(stage.status()).toBe('saving');
    write.pass();
    await waitUntil(() => expect(openIs(stage, old)).toBe(NEXT[way]));
    await idle(stage);
    await onDisk(stage);
    expect(stage.question()).toBeNull();
    expect(stage.session.getSnapshot().notice).toBeNull();
    expect(stage.session.getSnapshot().removed.has(SCHEMA_X.id)).toBe(false);

    if (way === 'create') {
      expect(await files(stage)).toContain(SHEET_PATH_N);
    }
  });
});

const REFUSALS: Record<string, (stage: Stage) => void> = {
  'the write of the contracts, once': (stage) =>
    stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, refuse),
  'the write of the contracts': (stage) => stage.storage.break('writeText', CONTRACTS_PATH_X),
  'the read of project.json after the sheet is back, once': (stage) =>
    stage.storage.before({ op: 'writeText', ends: SCHEMA_X.file, nth: 1 }, () =>
      stage.storage.before({ op: 'readText', ends: MANIFEST, nth: 1 }, refuse),
    ),
  'the read of project.json after the sheet is back': (stage) =>
    stage.storage.before({ op: 'writeText', ends: SCHEMA_X.file, nth: 1 }, () =>
      stage.storage.break('readText', MANIFEST),
    ),
  'the write of project.json after the sheet is back': (stage) =>
    stage.storage.before({ op: 'writeText', ends: SCHEMA_X.file, nth: 1 }, () =>
      stage.storage.break('writeText', MANIFEST),
    ),
  'the write of the sheet': (stage) => stage.storage.break('writeText', SCHEMA_X.file),
  'the write of the sheet and of the contracts': (stage) => {
    stage.storage.break('writeText', SCHEMA_X.file);
    stage.storage.break('writeText', CONTRACTS_PATH_X);
  },
};

describe('S-2 the return is refused: X stays open', () => {
  it.each(
    WAYS.flatMap((way) =>
      AUTOSAVE.flatMap((isAutosaveOn) =>
        Object.keys(REFUSALS).map((what) => [way, isAutosaveOn, what] as const),
      ),
    ),
  )('%s, autosave %s, %s', async (way, autosave, what) => {
    const stage = await lost(autosave);
    const old = stage.open();
    const { done } = go(stage, way, () => {
      REFUSALS[what]!(stage);
      void stage.save();
    });

    await idle(stage);
    kept(stage, old);
    expect(stage.error()?.code).toBe(what.startsWith('the read') ? 'manifest_unreadable' : 'io');
    expect(stage.question()).toBeNull();

    if (way === 'create') {
      expect(done()).toEqual({ ok: true });
      expect(names(stage)).toContain('N');
      stage.storage.mend();
      expect(await files(stage)).toContain(SHEET_PATH_N);
    }

    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    await onDisk(stage);
    expect(openIs(stage, old)).toBe('X');
  });
});

describe('S-3 a way out before or after the refusal does not let out silently', () => {
  const asked = async (stage: Stage, old: ReturnType<Stage['open']>) => {
    await waitUntil(() => expect(stage.question()).not.toBeNull());
    kept(stage, old);
    expect(stage.onLeave).not.toHaveBeenCalled();
    await cancelQuestion(stage);
    stage.storage.mend();
    await stage.save();
    await onDisk(stage);
  };

  const REFUSED_OUTS: [boolean, string, (stage: Stage) => void, boolean][] = [
    [false, 'to the projects', (stage) => stage.session.leave(), false],
    [false, 'D is chosen', (stage) => stage.session.select(SCHEMA_D.id), false],
    [true, 'D is chosen, refused for good', (stage) => stage.session.select(SCHEMA_D.id), true],
    [true, 'to the projects, refused for good', (stage) => stage.session.leave(), true],
  ];

  it.each(
    REFUSED_OUTS.map(
      ([autosave, what, out, isRefusedForGood]) =>
        [
          `autosave ${autosave}, before the refusal: ${what}`,
          { autosave, out, isRefusedForGood },
        ] as const,
    ),
  )('%s', async (_name, { autosave, out, isRefusedForGood }) => {
    const stage = await lost(autosave);
    const { write, old } = await standing(stage, 'create');

    out(stage);

    if (isRefusedForGood) {
      stage.storage.break('writeText', CONTRACTS_PATH_X);
    }

    write.fail();
    await asked(stage, old);
  });

  it.each(WAYS)('%s, before the refusal the window is closed', async (way) => {
    const stage = await lost();
    const { write, old } = await standing(stage, way);
    const { guard, close } = guardOf(stage);
    const closing = close();

    await nap();
    expect(guard.getState().open).toBe(false);
    write.fail();
    await waitUntil(() => expect(guard.getState().open).toBe(true));
    kept(stage, old);
    guard.answer('save');
    await closing.done;
    expect(closing.stopped()).toBe(false);
    await onDisk(stage);
  });

  it.each(WAYS)('%s, after one refusal: to the projects with autosave on', async (way) => {
    const stage = await lost(true);
    const { write, old } = await standing(stage, way);

    write.fail();
    await idle(stage);
    kept(stage, old);
    stage.session.leave();
    await waitUntil(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
    expect(stage.question()).toBeNull();
    await onDisk(stage);
  });

  it.each(WAYS)('%s, refused for good: to the projects with autosave on', async (way) => {
    const stage = await lost(true);
    const { write, old } = await standing(stage, way);

    stage.storage.break('writeText', CONTRACTS_PATH_X);
    write.fail();
    await idle(stage);
    stage.session.leave();
    await asked(stage, old);
  });
});

describe('S-4 "Don\'t save" lets out of X whatever its error is', () => {
  const answered = async (stage: Stage) => {
    await waitUntil(() => expect(stage.question()).not.toBeNull());
    expect(stage.question()!.hasHalfSavedLink ?? false).toBe(false);
    stage.session.answerLeave('discard');
  };

  it.each(WAYS.flatMap((way) => AUTOSAVE.map((isAutosaveOn) => [way, isAutosaveOn] as const)))(
    'an edit refused, %s, autosave %s',
    async (way, autosave) => {
      const stage = await createRoom({ autosave });
      const old = stage.open();

      stage.retitle('t1');
      stage.storage.break('writeText', CONTRACTS_PATH_X);
      await stage.save();
      expect(stage.status()).toBe('error');
      go(stage, way);
      await answered(stage);
      await waitUntil(() => expect(openIs(stage, old)).toBe(NEXT[way]));
      await idle(stage);
      expect(await stage.titleOnDisk()).toBe('loaded');
    },
  );

  it.each(WAYS.flatMap((way) => AUTOSAVE.map((isAutosaveOn) => [way, isAutosaveOn] as const)))(
    'the return refused in the middle of %s, the same way again, autosave %s',
    async (way, autosave) => {
      const stage = await lost(autosave);
      const old = stage.open();

      go(stage, way, () => {
        stage.storage.break('writeText', CONTRACTS_PATH_X);
        void stage.save();
      });

      await idle(stage);
      kept(stage, old);

      if (way === 'create') {
        void stage.session.create('N');
      } else {
        stage.session.select(fixtureY.id);
      }

      await answered(stage);
      await waitUntil(() => expect(openIs(stage, old)).not.toBe('X'));
      await idle(stage);
      expect(openIs(stage, old)).toBe(way === 'create' ? 'schemas/n-2.json' : fixtureY.file);
      expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
      expect(await stage.world.has(SCHEMA_X.file)).toBe(true);
    },
  );

  it.each<[Way, boolean]>([
    ['create', false],
    ['select', true],
  ])(
    '%s, another project lies in the folder: to the projects, autosave %s',
    async (way, isAutosaveOn) => {
      const stage = await lost(isAutosaveOn);
      const old = stage.open();
      const other = async () => {
        const raw = JSON.parse(await stage.world.get(MANIFEST)) as object;

        await stage.world.put(MANIFEST, JSON.stringify({ ...raw, id: 'p_other', name: 'Other' }));
      };

      go(stage, way, () => {
        stage.storage.before({ op: 'writeText', ends: SCHEMA_X.file, nth: 1 }, other);
        void stage.save();
      });

      await idle(stage);
      kept(stage, old);
      stage.session.leave();
      await answered(stage);
      await waitUntil(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
    },
  );
});

it.each(AUTOSAVE)(
  'S-5 X stays for an edit, its write is refused: the kept type goes to X; autosave %s',
  async (autosave) => {
    const stage = await createRoom({ autosave });
    const old = stage.open();

    go(stage, 'create', () => {
      expect(stage.session.addLater!({ type: 'service' })).toBe(true);
      stage.retitle('t1');
      stage.storage.break('writeText', CONTRACTS_PATH_X);
      void stage.save();
    });

    await idle(stage);
    kept(stage, old, 't1');
    expect(names(stage)).toContain('N');
    expect(stage.session.takeLater!(old.key)).toEqual([{ type: 'service' }]);
  },
);

describe('S-6 the return and what is begun in the list during the creation', () => {
  it('a new name of Y confirmed before N is written: written while the write of X stands', async () => {
    const stage = await lost();
    const { write, old } = await standing(stage, 'create', () => {
      void stage.save();
      void stage.session.rename(fixtureY.id, 'Y2');
    });

    // X stays for the name anyway: the creation does not wait, and the queue goes on
    expect((await stage.world.entries()).find((entry) => entry.id === fixtureY.id)!.name).toBe(
      'Y2',
    );
    expect(stage.status()).toBe('saving');
    write.pass();
    await waitUntil(() => expect(stage.status()).toBe('saved'));
    await idle(stage);
    expect(openIs(stage, old)).toBe('X');
    await onDisk(stage);
  });

  it('the deletion of D confirmed before N is written, the return refused', async () => {
    const stage = await lost();
    const { write, old } = await standing(stage, 'create', () => {
      void stage.save();
      void stage.session.remove(SCHEMA_D.id);
    });

    expect(await stage.world.fileOf(SCHEMA_D.id)).toBeUndefined();
    expect(stage.status()).toBe('saving');
    write.fail();
    await waitUntil(() => expect(stage.status()).toBe('error'));
    await idle(stage);
    kept(stage, old);
    expect(names(stage)).toContain('N');
  });

  it.each<[string, boolean]>([
    ['well', true],
    ['refused', false],
  ])(
    'a field opened while the creation already waits stays; the write ends %s',
    async (_how, ok) => {
      const stage = await lost();
      const { write, old } = await standing(stage, 'create');
      const close = stage.session.holdOpen!();

      if (ok) {
        write.pass();
      } else {
        write.fail();
      }

      await idle(stage);
      expect(openIs(stage, old)).toBe('X');
      expect(stage.status()).toBe(ok ? 'saved' : 'error');
      expect(names(stage)).toContain('N');

      if (ok) {
        await onDisk(stage);
      }

      close();
      await nap();
      expect(openIs(stage, old)).toBe('X');
    },
  );

  it('a field opened and closed before N is written, the return refused', async () => {
    const stage = await lost();
    let close = () => {};
    const { write, old } = await standing(stage, 'create', () => {
      void stage.save();
      close = stage.session.holdOpen!();
    });

    close();
    write.fail();
    await waitUntil(() => expect(stage.status()).toBe('error'));
    await idle(stage);
    kept(stage, old);
    expect(names(stage)).toContain('N');
  });
});

describe('S-7 the return hangs and the window is closed', () => {
  it.each(
    WAYS.flatMap((way) => (['discard', 'wait'] as const).map((left) => [way, left] as const)),
  )(
    '%s, the answer "%s"',
    async (way, answer) => {
      const stage = await lost();
      const { write } = await standing(stage, way);
      const { guard, close } = guardOf(stage);
      const closing = close();
      let isClosed = false;

      void closing.done.then(() => {
        isClosed = true;
      });

      await nap(5200);
      expect(guard.getState()).toMatchObject({ open: true, kind: 'slow' });
      expect(isClosed).toBe(false);
      guard.answer(answer);
      await nap();
      expect(isClosed).toBe(answer === 'discard');
      write.pass();
      await closing.done;
      expect(closing.stopped()).toBe(false);
      await waitUntil(() => onDisk(stage));
    },
    15000,
  );
});

describe('S-8 the way during which nothing returned', () => {
  const calls = (stage: Stage) => stage.calls().filter((call) => call.startsWith('write'));

  it.each(WAYS)('%s, nothing is edited: no write of X', async (way) => {
    const stage = await createRoom();
    const old = stage.open();

    go(stage, way);
    await waitUntil(() => expect(openIs(stage, old)).toBe(NEXT[way]));
    expect(calls(stage)).toEqual(
      way === 'create' ? [`writeText ${SHEET_PATH_N}`, `writeText ${MANIFEST}`] : [],
    );
  });

  it('Y is chosen, Ctrl+S in the middle: nothing is written', async () => {
    const stage = await createRoom();
    const old = stage.open();

    go(stage, 'select', () => {
      void stage.save();
    });

    await waitUntil(() => expect(openIs(stage, old)).toBe(fixtureY.file));
    expect(calls(stage)).toEqual([]);
  });

  it('the sheet is edited, autosave on: X is written before N', async () => {
    const stage = await createRoom({ autosave: true });
    const old = stage.open();

    stage.move(300);
    go(stage, 'create');
    await waitUntil(() => expect(openIs(stage, old)).toBe(SHEET_PATH_N));
    expect(calls(stage)).toEqual([
      `writeText ${SCHEMA_X.file}`,
      `writeText ${MANIFEST}`,
      `writeText ${SHEET_PATH_N}`,
      `writeText ${MANIFEST}`,
    ]);
  });
});

describe('S-11 the return hangs and the next thing is chosen during the choice of Y', () => {
  it.each<[string, (stage: Stage) => void, string]>([
    ['to the projects', (stage) => stage.session.leave(), 'out'],
    ['D is chosen', (stage) => stage.session.select(SCHEMA_D.id), SCHEMA_D.file],
  ])('%s, the write passes', async (_what, act, end) => {
    const stage = await lost();
    const { write, old } = await standing(stage, 'select');

    act(stage);
    write.pass();

    if (end === 'out') {
      await waitUntil(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
    } else {
      await waitUntil(() => expect(openIs(stage, old)).toBe(end));
    }

    expect(stage.question()).toBeNull();
    await onDisk(stage);
  });

  it.each<[string, (stage: Stage) => void, string]>([
    ['to the projects', (stage) => stage.session.leave(), 'out'],
    ['D is chosen', (stage) => stage.session.select(SCHEMA_D.id), SCHEMA_D.file],
  ])('%s, the write is refused; then "Save"', async (_what, act, end) => {
    const stage = await lost();
    const { write, old } = await standing(stage, 'select');

    act(stage);
    write.fail();
    await waitUntil(() => expect(stage.question()).not.toBeNull());
    kept2(stage, old);
    expect(stage.onLeave).not.toHaveBeenCalled();
    stage.session.answerLeave('save');

    if (end === 'out') {
      await waitUntil(() => expect(stage.onLeave).toHaveBeenCalledTimes(1));
    } else {
      await waitUntil(() => expect(openIs(stage, old)).toBe(end));
    }

    await onDisk(stage);
  });

  // under the question the way chosen last is still the aim
  const kept2 = (stage: Stage, old: ReturnType<Stage['open']>) => {
    expect(openIs(stage, old)).toBe('X');
    expect(old.persistence.status).toBe('error');
    expect(old.persistence.failure).toMatchObject({ isContractsOnly: true });
  };
});

describe('beyond the scenarios: nothing is lost silently, nobody is locked in', () => {
  it.each(WAYS)('%s: two refusals in a row, then "Save", then the same way', async (way) => {
    const stage = await lost();
    const old = stage.open();

    go(stage, way, () => {
      stage.storage.break('writeText', CONTRACTS_PATH_X);
      void stage.save();
    });

    await idle(stage);
    await stage.save();
    kept(stage, old);
    await stage.save();
    kept(stage, old);
    stage.storage.mend();
    await stage.save();
    await onDisk(stage);

    if (way === 'create') {
      void stage.session.create('N');
    } else {
      stage.session.select(fixtureY.id);
    }

    await waitUntil(() => expect(openIs(stage, old)).not.toBe('X'));
    await idle(stage);
    expect(stage.question()).toBeNull();
    await onDisk(stage);
  });

  it.each(WAYS)(
    '%s: an error written since, or undone since, does not hold the way',
    async (way) => {
      for (const end of ['written', 'undone'] as const) {
        const stage = await createRoom();
        const old = stage.open();

        stage.retitle('t1');
        stage.storage.break('writeText', CONTRACTS_PATH_X);
        await stage.save();
        expect(stage.status()).toBe('error');
        stage.storage.mend();

        if (end === 'written') {
          await stage.save();
        } else {
          stage.editor().undo();
        }

        expect(old.persistence.hasUnsavedChanges()).toBe(false);
        go(stage, way);
        await waitUntil(() => expect(openIs(stage, old)).toBe(NEXT[way]));
        expect(stage.question()).toBeNull();
        expect(await stage.titleOnDisk()).toBe(end === 'written' ? 't1' : 'loaded');
      }
    },
  );

  it.each(['pass', 'fail'] as const)(
    'create: an edit of X made while its return stands, the write ends: %s',
    async (end) => {
      const stage = await lost();
      const { write, old } = await standing(stage, 'create');

      stage.retitle('t9');
      write[end]();
      await idle(stage);
      expect(openIs(stage, old)).toBe('X');
      expect(docOf(stage)!.edges.e_1![0]).toMatchObject({ title: 't9' });
      expect(names(stage)).toContain('N');
      await stage.save();
      expect(stage.status()).toBe('saved');
      await onDisk(stage, 't9');
    },
  );

  it('select: an edit of X made while its return stands is in the write or X stays', async () => {
    for (const end of ['pass', 'fail'] as const) {
      const stage = await lost();
      const { write, old } = await standing(stage, 'select');

      stage.retitle('t9');
      write[end]();
      await idle(stage);

      if (openIs(stage, old) === 'X') {
        expect(docOf(stage)!.edges.e_1![0]).toMatchObject({ title: 't9' });
      } else {
        await onDisk(stage, 't9');
      }

      expect(openIs(stage, old)).toBe(end === 'pass' ? fixtureY.file : 'X');
    }
  });

  it('a type of the palette kept before the wait and an edit during it, refused: only the type is forgotten', async () => {
    const stage = await lost();
    const { write, old } = await standing(stage, 'create', () => {
      expect(stage.session.addLater!({ type: 'service' })).toBe(true);
      void stage.save();
    });

    stage.retitle('t9');
    write.fail();
    await idle(stage);
    kept(stage, old, 't9');
    expect(names(stage)).toContain('N');
    expect(stage.session.takeLater!(old.key) ?? []).toEqual([]);
    expect(Object.keys(stage.editor().schema.nodes)).toHaveLength(2);
    stage.editor().undo();
    expect(docOf(stage)!.edges.e_1![0]).toMatchObject({ title: 'loaded' });
    stage.editor().redo();
    await stage.save();
    await onDisk(stage, 't9');
    expect(await files(stage)).toEqual(
      expect.arrayContaining([SCHEMA_X.file, fixtureY.file, SCHEMA_D.file, SHEET_PATH_N]),
    );
  });

  it.each<[Way, 'pass' | 'fail']>([
    ['create', 'pass'],
    ['create', 'fail'],
    ['select', 'pass'],
    ['select', 'fail'],
  ])('%s: X was never lost, the write of its edit is slow and ends: %s', async (way, end) => {
    const stage = await createRoom();
    const write = stand(stage);
    const old = stage.open();

    go(stage, way, () => {
      stage.retitle('t1');
      void stage.save();
    });

    await write.reached;
    await nap();
    expect(openIs(stage, old)).toBe('X');
    write[end]();
    await waitUntil(() => expect(old.persistence.status).toBe(end === 'pass' ? 'saved' : 'error'));
    await idle(stage);

    if (end === 'pass') {
      // an edit made during the creation keeps X open
      expect(openIs(stage, old)).toBe(way === 'create' ? 'X' : fixtureY.file);
      await onDisk(stage, 't1');
    } else {
      kept(stage, old, 't1');
      await stage.save();
      await onDisk(stage, 't1');
    }
  });

  it.each(
    (['alone', 'create', 'select'] as const).flatMap((way) =>
      (['pass', 'fail'] as const).map((end) => [way, end] as const),
    ),
  )('X is deleted while its return stands (%s), the write ends: %s', async (way, end) => {
    const stage = await lost();
    const write = stand(stage);

    if (way === 'alone') {
      void stage.save();
    } else {
      go(stage, way, () => {
        void stage.save();
      });
    }

    await write.reached;
    await nap();
    let removed: unknown;

    void stage.session.remove(SCHEMA_X.id).then((result) => {
      removed = result;
    });

    await nap();
    write[end]();
    await waitUntil(() => expect(removed).toEqual({ ok: true }));
    await idle(stage);
    await nap();
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
    expect(await stage.world.has(SCHEMA_X.file)).toBe(false);
    expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
    expect(stage.open().schemaId).not.toBe(SCHEMA_X.id);
    expect(stage.session.getSnapshot().notice).toBeNull();
    expect((await stage.world.entries()).map((entry) => entry.id)).toEqual(
      expect.arrayContaining([fixtureY.id, SCHEMA_D.id]),
    );
  });

  it.each(WAYS)('%s: "Rename X" in the queue during the wait, the write refused', async (way) => {
    const stage = await lost();
    const { write, old } = await standing(stage, way);
    const renamed = stage.session.rename(SCHEMA_X.id, 'X1');

    write.fail();
    expect(await renamed).toEqual({ ok: true });
    await idle(stage);
    expect(openIs(stage, old)).toBe('X');
    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect((await stage.world.entries()).find((entry) => entry.id === SCHEMA_X.id)!.name).toBe(
      'X1',
    );
    expect(
      await stage.titleOnDisk(
        (await stage.world.fileOf(SCHEMA_X.id))!.replace('.json', '.contracts.json'),
      ),
    ).toBe('loaded');
  });

  it.each(WAYS)('%s: the window is closed after the refusal, "Don\'t save"', async (way) => {
    const stage = await lost();
    const { write, old } = await standing(stage, way);

    stage.storage.break('writeText', CONTRACTS_PATH_X);
    write.fail();
    await idle(stage);
    kept(stage, old);
    const { guard, close } = guardOf(stage);
    const closing = close();

    await waitUntil(() => expect(guard.getState().open).toBe(true));
    guard.answer('discard');
    await closing.done;
    expect(closing.stopped()).toBe(false);
  });

  it('the window is closed while Y is read, before anything of X stands; the return is refused', async () => {
    const stage = await lost();
    const old = stage.open();
    const { guard, close } = guardOf(stage);
    let closing: ReturnType<typeof close> | null = null;

    go(stage, 'select', () => {
      stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, refuse);
      void stage.save();
      closing = close();
    });

    await waitUntil(() => expect(guard.getState().open).toBe(true));
    kept(stage, old);
    guard.answer('cancel');
    await closing!.done;
    expect(closing!.stopped()).toBe(true);
    await stage.save();
    await onDisk(stage);
  });

  it.each(WAYS)('%s: X came back by itself meanwhile: the way goes on', async (way) => {
    const stage = await lost();
    const old = stage.open();

    go(stage, way, () => {
      stage.storage.before({ op: 'readText', ends: MANIFEST, nth: way === 'create' ? 2 : 1 }, () =>
        comesBack(stage),
      );
      void stage.save();
    });

    await waitUntil(() => expect(openIs(stage, old)).toBe(NEXT[way]));
    await idle(stage);
    expect(await stage.titleOnDisk()).toBe('theirs');
    expect(stage.question()).toBeNull();
  });
});
