// @vitest-environment node
// SSD-946 (tester): the way to the next schema waits for the return of the open one. X is open, its contracts were edited
// and saved by this window; another program took the entry and both files of X out, the window knows it, nothing is
// edited and the yellow bar stands. «The way»: the creation of N, or the choice of Y in the list. In the middle of it
// X is saved, and the write of its contracts stands or is refused. Scenarios S-1…S-8 and S-11; the hand is S-9 in
// tests/e2e/save/bring-wait.spec.ts, the pointer in the header is bring-wait-pointer.test.ts.
import { describe, expect, it } from 'vitest';
import { barStands } from '../../../src/features/editor/screen/project-session';
import { StorageError } from '../../../src/storage/errors';
import { D, X, XC, Z as Y, comesBack, lose, room } from './loss';
import type { Stage } from './loss';
import { MANIFEST, cancelQuestion, docOf, guardOf } from './move';
import { until } from './stage';

type Way = 'create' | 'select';
const WAYS: Way[] = ['create', 'select'];
const AUTOSAVE = [false, true];
const N = 'schemas/n.json';

const refuse = (): void => {
  throw new StorageError('io', 'refused once', {});
};

/** Longer than any chain of the session over a storage in memory; no timer of the application is that short. */
const nap = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

/** X is lost and the window knows it: nothing is unsaved, the bar offers to save it. */
async function lost(autosave = false): Promise<Stage> {
  const s = await room({ autosave });

  await lose(s, 'whole');
  await s.session.rename(Y.id, 'Y1');
  expect(s.session.getSnapshot().removed.has(X.id)).toBe(true);
  expect(barStands(s.session.getSnapshot(), autosave)).toBe(true);
  expect(s.open().persistence.hasUnsavedChanges()).toBe(false);
  s.st.log = [];

  return s;
}

/** Starts the way; `act` runs right before N is written (create) or Y is read (select). */
function go(s: Stage, way: Way, act: () => void = () => {}): { done: () => unknown } {
  let done: unknown = 'under way';

  if (way === 'create') {
    s.st.before('writeText', N, 1, act);
    void s.session.create('N').then((result) => (done = result));
  } else {
    s.st.before('readText', Y.file, 1, act);
    s.session.select(Y.id);
  }

  return { done: () => done };
}

/** The next write of the file stands until it is let go: well, or refused. */
function stand(s: Stage, file = XC) {
  let reach = () => {};
  let letGo: (ok: boolean) => void = () => {};
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const gate = new Promise<boolean>((resolve) => (letGo = resolve));

  s.st.before('writeText', file, 1, async () => {
    reach();

    if (!(await gate)) {
      refuse();
    }
  });

  return { reached, pass: () => letGo(true), fail: () => letGo(false) };
}

/** In the middle of the way X is saved, and the write of its contracts stands. */
async function standing(s: Stage, way: Way, save: () => void = () => void s.save()) {
  const write = stand(s);
  const old = s.open();
  const way_ = go(s, way, save);

  await write.reached;
  await nap();

  return { write, old, done: way_.done };
}

const idle = (s: Stage) => until(() => expect(s.session.getSnapshot().busy).toBe(false));
const names = (s: Stage) => s.session.getSnapshot().project.manifest.schemas.map((e) => e.name);
const files = async (s: Stage) => (await s.w.entries()).map((e) => e.file);
/** Which schema is open: X is the very session the test began with. */
const openIs = (s: Stage, old: ReturnType<Stage['open']>) => {
  const now = s.open();

  if (now === old) {
    return 'X';
  }

  return s.session.getSnapshot().project.manifest.schemas.find((e) => e.id === now.schemaId)!.file;
};

const NEXT = { create: N, select: Y.file };

/** X is in the project with its sheet and the contracts of the window. */
async function onDisk(s: Stage, title = 'loaded') {
  expect(await s.w.fileOf(X.id)).toBe(X.file);
  expect(await s.w.has(X.file)).toBe(true);
  expect(await s.titleOnDisk()).toBe(title);
}

/** X is open, its error is shown, its contracts are in the window, and nobody is asked. */
function kept(s: Stage, old: ReturnType<Stage['open']>, title = 'loaded') {
  expect(openIs(s, old)).toBe('X');
  expect(old.persistence.status).toBe('error');
  expect(old.persistence.failure).not.toBeNull();
  expect(old.persistence.hasUnsavedChanges()).toBe(true);
  expect(docOf(s)!.edges.e_1![0]).toMatchObject({ title });
  expect(s.session.getSnapshot().switching ?? false).toBe(false);
}

describe('S-1 the way waits for the return and then ends', () => {
  it.each<[Way, boolean, string, (s: Stage) => void]>([
    ['create', false, 'Ctrl+S', (s) => void s.save()],
    ['create', true, 'the button of the bar', (s) => s.session.saveLost()],
    [
      'select',
      false,
      'the button of the bar, twice',
      (s) => {
        s.session.saveLost();
        s.session.saveLost();
      },
    ],
    ['select', true, 'Ctrl+S four times', (s) => [1, 2, 3, 4].forEach(() => void s.save())],
  ])('%s, autosave %s, %s', async (way, autosave, _by, save) => {
    const s = await lost(autosave);
    const { write, old } = await standing(s, way, () => save(s));

    expect(openIs(s, old)).toBe('X');
    expect(s.status()).toBe('saving');
    write.pass();
    await until(() => expect(openIs(s, old)).toBe(NEXT[way]));
    await idle(s);
    await onDisk(s);
    expect(s.question()).toBeNull();
    expect(s.session.getSnapshot().notice).toBeNull();
    expect(s.session.getSnapshot().removed.has(X.id)).toBe(false);

    if (way === 'create') {
      expect(await files(s)).toContain(N);
    }
  });
});

const REFUSALS: Record<string, (s: Stage) => void> = {
  'the write of the contracts, once': (s) => s.st.before('writeText', XC, 1, refuse),
  'the write of the contracts': (s) => s.st.break('writeText', XC),
  'the read of project.json after the sheet is back, once': (s) =>
    s.st.before('writeText', X.file, 1, () => s.st.before('readText', MANIFEST, 1, refuse)),
  'the read of project.json after the sheet is back': (s) =>
    s.st.before('writeText', X.file, 1, () => s.st.break('readText', MANIFEST)),
  'the write of project.json after the sheet is back': (s) =>
    s.st.before('writeText', X.file, 1, () => s.st.break('writeText', MANIFEST)),
  'the write of the sheet': (s) => s.st.break('writeText', X.file),
  'the write of the sheet and of the contracts': (s) => {
    s.st.break('writeText', X.file);
    s.st.break('writeText', XC);
  },
};

describe('S-2 the return is refused: X stays open', () => {
  it.each(
    WAYS.flatMap((way) =>
      AUTOSAVE.flatMap((auto) => Object.keys(REFUSALS).map((what) => [way, auto, what] as const)),
    ),
  )('%s, autosave %s, %s', async (way, autosave, what) => {
    const s = await lost(autosave);
    const old = s.open();
    const { done } = go(s, way, () => {
      REFUSALS[what]!(s);
      void s.save();
    });

    await idle(s);
    kept(s, old);
    expect(s.error()?.code).toBe(what.startsWith('the read') ? 'manifest_unreadable' : 'io');
    expect(s.question()).toBeNull();

    if (way === 'create') {
      expect(done()).toEqual({ ok: true });
      expect(names(s)).toContain('N');
      s.st.mend();
      expect(await files(s)).toContain(N);
    }

    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    await onDisk(s);
    expect(openIs(s, old)).toBe('X');
  });
});

describe('S-3 a way out before or after the refusal does not let out silently', () => {
  const asked = async (s: Stage, old: ReturnType<Stage['open']>) => {
    await until(() => expect(s.question()).not.toBeNull());
    kept(s, old);
    expect(s.onLeave).not.toHaveBeenCalled();
    await cancelQuestion(s);
    s.st.mend();
    await s.save();
    await onDisk(s);
  };

  it.each<[boolean, string, (s: Stage) => void, boolean]>([
    [false, 'to the projects', (s) => s.session.leave(), false],
    [false, 'D is chosen', (s) => s.session.select(D.id), false],
    [true, 'D is chosen, refused for good', (s) => s.session.select(D.id), true],
    [true, 'to the projects, refused for good', (s) => s.session.leave(), true],
  ])('autosave %s, before the refusal: %s', async (autosave, _what, out, always) => {
    const s = await lost(autosave);
    const { write, old } = await standing(s, 'create');

    out(s);

    if (always) {
      s.st.break('writeText', XC);
    }

    write.fail();
    await asked(s, old);
  });

  it.each(WAYS)('%s, before the refusal the window is closed', async (way) => {
    const s = await lost();
    const { write, old } = await standing(s, way);
    const { guard, close } = guardOf(s);
    const closing = close();

    await nap();
    expect(guard.getState().open).toBe(false);
    write.fail();
    await until(() => expect(guard.getState().open).toBe(true));
    kept(s, old);
    guard.answer('save');
    await closing.done;
    expect(closing.stopped()).toBe(false);
    await onDisk(s);
  });

  it.each(WAYS)('%s, after one refusal: to the projects with autosave on', async (way) => {
    const s = await lost(true);
    const { write, old } = await standing(s, way);

    write.fail();
    await idle(s);
    kept(s, old);
    s.session.leave();
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    expect(s.question()).toBeNull();
    await onDisk(s);
  });

  it.each(WAYS)('%s, refused for good: to the projects with autosave on', async (way) => {
    const s = await lost(true);
    const { write, old } = await standing(s, way);

    s.st.break('writeText', XC);
    write.fail();
    await idle(s);
    s.session.leave();
    await asked(s, old);
  });
});

describe('S-4 "Don\'t save" lets out of X whatever its error is', () => {
  const answered = async (s: Stage) => {
    await until(() => expect(s.question()).not.toBeNull());
    expect(s.question()!.linkedHalfSaved ?? false).toBe(false);
    s.session.answerLeave('discard');
  };

  it.each(WAYS.flatMap((way) => AUTOSAVE.map((auto) => [way, auto] as const)))(
    'an edit refused, %s, autosave %s',
    async (way, autosave) => {
      const s = await room({ autosave });
      const old = s.open();

      s.retitle('t1');
      s.st.break('writeText', XC);
      await s.save();
      expect(s.status()).toBe('error');
      go(s, way);
      await answered(s);
      await until(() => expect(openIs(s, old)).toBe(NEXT[way]));
      await idle(s);
      expect(await s.titleOnDisk()).toBe('loaded');
    },
  );
  it.each(WAYS.flatMap((way) => AUTOSAVE.map((auto) => [way, auto] as const)))(
    'the return refused in the middle of %s, the same way again, autosave %s',
    async (way, autosave) => {
      const s = await lost(autosave);
      const old = s.open();

      go(s, way, () => {
        s.st.break('writeText', XC);
        void s.save();
      });
      await idle(s);
      kept(s, old);

      if (way === 'create') {
        void s.session.create('N');
      } else {
        s.session.select(Y.id);
      }

      await answered(s);
      await until(() => expect(openIs(s, old)).not.toBe('X'));
      await idle(s);
      expect(openIs(s, old)).toBe(way === 'create' ? 'schemas/n-2.json' : Y.file);
      expect(await s.w.has(XC)).toBe(false);
      expect(await s.w.has(X.file)).toBe(true);
    },
  );
  it.each<[Way, boolean]>([
    ['create', false],
    ['select', true],
  ])('%s, another project lies in the folder: to the projects, autosave %s', async (way, auto) => {
    const s = await lost(auto);
    const old = s.open();
    const other = async () => {
      const raw = JSON.parse(await s.w.get(MANIFEST)) as object;

      await s.w.put(MANIFEST, JSON.stringify({ ...raw, id: 'p_other', name: 'Other' }));
    };

    go(s, way, () => {
      s.st.before('writeText', X.file, 1, other);
      void s.save();
    });
    await idle(s);
    kept(s, old);
    s.session.leave();
    await answered(s);
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
  });
});

it.each(AUTOSAVE)(
  'S-5 X stays for an edit, its write is refused: the kept type goes to X; autosave %s',
  async (autosave) => {
    const s = await room({ autosave });
    const old = s.open();

    go(s, 'create', () => {
      expect(s.session.addLater!({ type: 'service' })).toBe(true);
      s.retitle('t1');
      s.st.break('writeText', XC);
      void s.save();
    });
    await idle(s);
    kept(s, old, 't1');
    expect(names(s)).toContain('N');
    expect(s.session.takeLater!(old.key)).toEqual([{ type: 'service' }]);
  },
);

describe('S-6 the return and what is begun in the list during the creation', () => {
  it('a new name of Y confirmed before N is written: written while the write of X stands', async () => {
    const s = await lost();
    const { write, old } = await standing(s, 'create', () => {
      void s.save();
      void s.session.rename(Y.id, 'Y2');
    });

    // X stays for the name anyway: the creation does not wait, and the queue goes on
    expect((await s.w.entries()).find((e) => e.id === Y.id)!.name).toBe('Y2');
    expect(s.status()).toBe('saving');
    write.pass();
    await until(() => expect(s.status()).toBe('saved'));
    await idle(s);
    expect(openIs(s, old)).toBe('X');
    await onDisk(s);
  });
  it('the deletion of D confirmed before N is written, the return refused', async () => {
    const s = await lost();
    const { write, old } = await standing(s, 'create', () => {
      void s.save();
      void s.session.remove(D.id);
    });

    expect(await s.w.fileOf(D.id)).toBeUndefined();
    expect(s.status()).toBe('saving');
    write.fail();
    await until(() => expect(s.status()).toBe('error'));
    await idle(s);
    kept(s, old);
    expect(names(s)).toContain('N');
  });
  it.each<[string, boolean]>([
    ['well', true],
    ['refused', false],
  ])(
    'a field opened while the creation already waits stays; the write ends %s',
    async (_how, ok) => {
      const s = await lost();
      const { write, old } = await standing(s, 'create');
      const close = s.session.holdOpen!();

      if (ok) {
        write.pass();
      } else {
        write.fail();
      }

      await idle(s);
      expect(openIs(s, old)).toBe('X');
      expect(s.status()).toBe(ok ? 'saved' : 'error');
      expect(names(s)).toContain('N');

      if (ok) {
        await onDisk(s);
      }

      close();
      await nap();
      expect(openIs(s, old)).toBe('X');
    },
  );
  it('a field opened and closed before N is written, the return refused', async () => {
    const s = await lost();
    let close = () => {};
    const { write, old } = await standing(s, 'create', () => {
      void s.save();
      close = s.session.holdOpen!();
    });

    close();
    write.fail();
    await until(() => expect(s.status()).toBe('error'));
    await idle(s);
    kept(s, old);
    expect(names(s)).toContain('N');
  });
});

describe('S-7 the return hangs and the window is closed', () => {
  it.each(WAYS.flatMap((way) => (['discard', 'wait'] as const).map((a) => [way, a] as const)))(
    '%s, the answer "%s"',
    async (way, answer) => {
      const s = await lost();
      const { write } = await standing(s, way);
      const { guard, close } = guardOf(s);
      const closing = close();
      let closed = false;

      void closing.done.then(() => (closed = true));
      await nap(5200);
      expect(guard.getState()).toMatchObject({ open: true, kind: 'slow' });
      expect(closed).toBe(false);
      guard.answer(answer);
      await nap();
      expect(closed).toBe(answer === 'discard');
      write.pass();
      await closing.done;
      expect(closing.stopped()).toBe(false);
      await until(() => onDisk(s));
    },
    15000,
  );
});

describe('S-8 the way during which nothing returned', () => {
  const calls = (s: Stage) => s.calls().filter((c) => c.startsWith('write'));

  it.each(WAYS)('%s, nothing is edited: no write of X', async (way) => {
    const s = await room();
    const old = s.open();

    go(s, way);
    await until(() => expect(openIs(s, old)).toBe(NEXT[way]));
    expect(calls(s)).toEqual(way === 'create' ? [`writeText ${N}`, `writeText ${MANIFEST}`] : []);
  });
  it('Y is chosen, Ctrl+S in the middle: nothing is written', async () => {
    const s = await room();
    const old = s.open();

    go(s, 'select', () => void s.save());
    await until(() => expect(openIs(s, old)).toBe(Y.file));
    expect(calls(s)).toEqual([]);
  });
  it('the sheet is edited, autosave on: X is written before N', async () => {
    const s = await room({ autosave: true });
    const old = s.open();

    s.move(300);
    go(s, 'create');
    await until(() => expect(openIs(s, old)).toBe(N));
    expect(calls(s)).toEqual([
      `writeText ${X.file}`,
      `writeText ${MANIFEST}`,
      `writeText ${N}`,
      `writeText ${MANIFEST}`,
    ]);
  });
});

describe('S-11 the return hangs and the next thing is chosen during the choice of Y', () => {
  it.each<[string, (s: Stage) => void, string]>([
    ['to the projects', (s) => s.session.leave(), 'out'],
    ['D is chosen', (s) => s.session.select(D.id), D.file],
  ])('%s, the write passes', async (_what, act, end) => {
    const s = await lost();
    const { write, old } = await standing(s, 'select');

    act(s);
    write.pass();

    if (end === 'out') {
      await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    } else {
      await until(() => expect(openIs(s, old)).toBe(end));
    }

    expect(s.question()).toBeNull();
    await onDisk(s);
  });
  it.each<[string, (s: Stage) => void, string]>([
    ['to the projects', (s) => s.session.leave(), 'out'],
    ['D is chosen', (s) => s.session.select(D.id), D.file],
  ])('%s, the write is refused; then "Save"', async (_what, act, end) => {
    const s = await lost();
    const { write, old } = await standing(s, 'select');

    act(s);
    write.fail();
    await until(() => expect(s.question()).not.toBeNull());
    kept2(s, old);
    expect(s.onLeave).not.toHaveBeenCalled();
    s.session.answerLeave('save');

    if (end === 'out') {
      await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    } else {
      await until(() => expect(openIs(s, old)).toBe(end));
    }

    await onDisk(s);
  });
  // under the question the way chosen last is still the aim
  const kept2 = (s: Stage, old: ReturnType<Stage['open']>) => {
    expect(openIs(s, old)).toBe('X');
    expect(old.persistence.status).toBe('error');
    expect(old.persistence.failure).toMatchObject({ contracts: true });
  };
});

describe('beyond the scenarios: nothing is lost silently, nobody is locked in', () => {
  it.each(WAYS)('%s: two refusals in a row, then "Save", then the same way', async (way) => {
    const s = await lost();
    const old = s.open();

    go(s, way, () => {
      s.st.break('writeText', XC);
      void s.save();
    });
    await idle(s);
    await s.save();
    kept(s, old);
    await s.save();
    kept(s, old);
    s.st.mend();
    await s.save();
    await onDisk(s);

    if (way === 'create') {
      void s.session.create('N');
    } else {
      s.session.select(Y.id);
    }

    await until(() => expect(openIs(s, old)).not.toBe('X'));
    await idle(s);
    expect(s.question()).toBeNull();
    await onDisk(s);
  });

  it.each(WAYS)(
    '%s: an error written since, or undone since, does not hold the way',
    async (way) => {
      for (const end of ['written', 'undone'] as const) {
        const s = await room();
        const old = s.open();

        s.retitle('t1');
        s.st.break('writeText', XC);
        await s.save();
        expect(s.status()).toBe('error');
        s.st.mend();

        if (end === 'written') {
          await s.save();
        } else {
          s.editor().undo();
        }

        expect(old.persistence.hasUnsavedChanges()).toBe(false);
        go(s, way);
        await until(() => expect(openIs(s, old)).toBe(NEXT[way]));
        expect(s.question()).toBeNull();
        expect(await s.titleOnDisk()).toBe(end === 'written' ? 't1' : 'loaded');
      }
    },
  );

  it.each(['pass', 'fail'] as const)(
    'create: an edit of X made while its return stands, the write ends: %s',
    async (end) => {
      const s = await lost();
      const { write, old } = await standing(s, 'create');

      s.retitle('t9');
      write[end]();
      await idle(s);
      expect(openIs(s, old)).toBe('X');
      expect(docOf(s)!.edges.e_1![0]).toMatchObject({ title: 't9' });
      expect(names(s)).toContain('N');
      await s.save();
      expect(s.status()).toBe('saved');
      await onDisk(s, 't9');
    },
  );

  it('select: an edit of X made while its return stands is in the write or X stays', async () => {
    for (const end of ['pass', 'fail'] as const) {
      const s = await lost();
      const { write, old } = await standing(s, 'select');

      s.retitle('t9');
      write[end]();
      await idle(s);

      if (openIs(s, old) === 'X') {
        expect(docOf(s)!.edges.e_1![0]).toMatchObject({ title: 't9' });
      } else {
        await onDisk(s, 't9');
      }

      expect(openIs(s, old)).toBe(end === 'pass' ? Y.file : 'X');
    }
  });

  it('a type of the palette kept before the wait and an edit during it, refused: only the type is forgotten', async () => {
    const s = await lost();
    const { write, old } = await standing(s, 'create', () => {
      expect(s.session.addLater!({ type: 'service' })).toBe(true);
      void s.save();
    });

    s.retitle('t9');
    write.fail();
    await idle(s);
    kept(s, old, 't9');
    expect(names(s)).toContain('N');
    expect(s.session.takeLater!(old.key) ?? []).toEqual([]);
    expect(Object.keys(s.editor().schema.nodes)).toHaveLength(2);
    s.editor().undo();
    expect(docOf(s)!.edges.e_1![0]).toMatchObject({ title: 'loaded' });
    s.editor().redo();
    await s.save();
    await onDisk(s, 't9');
    expect(await files(s)).toEqual(expect.arrayContaining([X.file, Y.file, D.file, N]));
  });

  it.each<[Way, 'pass' | 'fail']>([
    ['create', 'pass'],
    ['create', 'fail'],
    ['select', 'pass'],
    ['select', 'fail'],
  ])('%s: X was never lost, the write of its edit is slow and ends: %s', async (way, end) => {
    const s = await room();
    const write = stand(s);
    const old = s.open();

    go(s, way, () => {
      s.retitle('t1');
      void s.save();
    });
    await write.reached;
    await nap();
    expect(openIs(s, old)).toBe('X');
    write[end]();
    await until(() => expect(old.persistence.status).toBe(end === 'pass' ? 'saved' : 'error'));
    await idle(s);

    if (end === 'pass') {
      // an edit during the creation keeps X (SSD-905)
      expect(openIs(s, old)).toBe(way === 'create' ? 'X' : Y.file);
      await onDisk(s, 't1');
    } else {
      kept(s, old, 't1');
      await s.save();
      await onDisk(s, 't1');
    }
  });

  it.each(
    (['alone', 'create', 'select'] as const).flatMap((way) =>
      (['pass', 'fail'] as const).map((end) => [way, end] as const),
    ),
  )('X is deleted while its return stands (%s), the write ends: %s', async (way, end) => {
    const s = await lost();
    const write = stand(s);

    if (way === 'alone') {
      void s.save();
    } else {
      go(s, way, () => void s.save());
    }

    await write.reached;
    await nap();
    let removed: unknown;

    void s.session.remove(X.id).then((result) => (removed = result));
    await nap();
    write[end]();
    await until(() => expect(removed).toEqual({ ok: true }));
    await idle(s);
    await nap();
    expect(await s.w.fileOf(X.id)).toBeUndefined();
    expect(await s.w.has(X.file)).toBe(false);
    expect(await s.w.has(XC)).toBe(false);
    expect(s.open().schemaId).not.toBe(X.id);
    expect(s.session.getSnapshot().notice).toBeNull();
    expect((await s.w.entries()).map((e) => e.id)).toEqual(expect.arrayContaining([Y.id, D.id]));
  });

  it.each(WAYS)('%s: "Rename X" in the queue during the wait, the write refused', async (way) => {
    const s = await lost();
    const { write, old } = await standing(s, way);
    const renamed = s.session.rename(X.id, 'X1');

    write.fail();
    expect(await renamed).toEqual({ ok: true });
    await idle(s);
    expect(openIs(s, old)).toBe('X');
    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect((await s.w.entries()).find((e) => e.id === X.id)!.name).toBe('X1');
    expect(await s.titleOnDisk((await s.w.fileOf(X.id))!.replace('.json', '.contracts.json'))).toBe(
      'loaded',
    );
  });

  it.each(WAYS)('%s: the window is closed after the refusal, "Don\'t save"', async (way) => {
    const s = await lost();
    const { write, old } = await standing(s, way);

    s.st.break('writeText', XC);
    write.fail();
    await idle(s);
    kept(s, old);
    const { guard, close } = guardOf(s);
    const closing = close();

    await until(() => expect(guard.getState().open).toBe(true));
    guard.answer('discard');
    await closing.done;
    expect(closing.stopped()).toBe(false);
  });

  it('the window is closed while Y is read, before anything of X stands; the return is refused', async () => {
    const s = await lost();
    const old = s.open();
    const { guard, close } = guardOf(s);
    let closing: ReturnType<typeof close> | null = null;

    go(s, 'select', () => {
      s.st.before('writeText', XC, 1, refuse);
      void s.save();
      closing = close();
    });
    await until(() => expect(guard.getState().open).toBe(true));
    kept(s, old);
    guard.answer('cancel');
    await closing!.done;
    expect(closing!.stopped()).toBe(true);
    await s.save();
    await onDisk(s);
  });

  it.each(WAYS)('%s: X came back by itself meanwhile: the way goes on', async (way) => {
    const s = await lost();
    const old = s.open();

    go(s, way, () => {
      s.st.before('readText', MANIFEST, way === 'create' ? 2 : 1, () => comesBack(s));
      void s.save();
    });
    await until(() => expect(openIs(s, old)).toBe(NEXT[way]));
    await idle(s);
    expect(await s.titleOnDisk()).toBe('theirs');
    expect(s.question()).toBeNull();
  });
});
