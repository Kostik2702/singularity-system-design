// SSD-959 (tester), through the session: the sign "a schema is on its way" (`isSwitching`) goes in the very moment the
// choice is called off, unless something else is on its way. Scenarios S-1, S-2, S-4, S-5, S-6 of the ticket. The window
// "Export" itself: called-off.test.tsx here and tests/e2e/save/called-off.spec.ts; random runs: tests/editor/turn.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectSession, somethingBegun } from '@/features/editor/screen/project-session';
import { arrive, calm, four, type Four } from '@tests/editor/turn/support';

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

const sign = (w: Four) => w.now().isSwitching ?? false;
/** The values the sign took, one per change. */
const signs = (w: Four) =>
  w.seen.map((s) => s.isSwitching ?? false).filter((v, i, all) => v !== (all[i - 1] ?? false));
/** The first write of the file of a schema stops: its name is being written. */
const naming = (w: Four, id: string) => w.stop('writeText', w.fileOf[id]!);
const list = (w: Four) => w.stop('writeText', 'project.json');

/** What was begun, and what calls the choice off. */
type Off = () => Promise<void> | void;
const deletion = async (w: Four, choose: string | null = w.y): Promise<Off> => {
  const gate = list(w);

  void w.session.remove(w.v);
  await arrive(gate, 'the deletion of V');

  if (choose !== null) {
    w.session.select(choose);
  }

  return () => gate.fail();
};

const slowX = async (w: Four, choose = w.y): Promise<Off> => {
  w.edit('M');
  const gate = w.stop('writeText', w.fileOf[w.x]!);

  void w.session.unsavedWork.save();
  await arrive(gate, 'the write of X');
  w.session.select(choose);

  return async () => {
    w.disk.failOn('writeText', w.fileOf[w.x]!);
    gate.fail();
    await calm();
    expect(w.now().leaveQuestion, 'X is asked about').not.toBeNull();
    w.session.answerLeave('cancel');
  };
};

const reversal = (w: Four, first: () => void): Off => {
  let end: (value: never) => void = () => {};
  const { trackReversal } = w.now().session as unknown as {
    trackReversal(done: Promise<never>): void;
  };

  trackReversal(new Promise((resolve) => (end = resolve)));
  first();
  const notice = { kind: 'reverseBlocked', path: 'c.json' };

  return () => end({ notice, isRefused: true, isUntold: true } as never);
};

describe('S-1: the sign goes at once, the queue goes on', () => {
  const ROWS: [string, string | null, (w: Four) => Promise<Off> | Off, boolean?][] = [
    ['V is being deleted, Y chosen; the deletion fails', 'delete', (w) => deletion(w)],
    ['X is being written, Y chosen; the write fails, "Cancel"', null, (w) => slowX(w)],
    [
      'V is being renamed, Y chosen; the name fails',
      'rename',
      async (w) => {
        const gate = naming(w, w.v);

        void w.session.rename(w.v, 'V2');
        await arrive(gate, 'the name of V');
        w.session.select(w.y);

        return () => gate.fail();
      },
    ],
    [
      'an edge of X is being reversed, Y chosen; the reversal is refused',
      'reverseBlocked',
      (w) => reversal(w, () => w.session.select(w.y)),
    ],
    [
      'X is not saved, Y chosen, "Save"; the write fails',
      'unsaved',
      async (w) => {
        w.edit('M');
        w.session.select(w.y);
        expect(w.now().leaveQuestion).not.toBeNull();
        const gate = w.stop('writeText', w.fileOf[w.x]!);

        w.session.answerLeave('save');
        await arrive(gate, 'the write of X');

        return () => {
          w.disk.failOn('writeText', w.fileOf[w.x]!);
          gate.fail();
        };
      },
      false,
    ],
    [
      'X itself is being deleted; the deletion fails',
      'delete',
      async (w) => {
        const gate = list(w);

        void w.session.remove(w.x);
        await arrive(gate, 'the deletion of X');

        return () => gate.fail();
      },
    ],
    [
      'Zulu is being created, Y chosen; the creation fails',
      'create',
      async (w) => {
        const gate = list(w);

        void w.session.create('Zulu');
        await arrive(gate, 'the creation');
        w.session.select(w.y);

        return () => gate.fail();
      },
    ],
  ];

  it.each(ROWS)('%s', async (_name, notice, begin, autosave = true) => {
    const w = await four({ autosave });
    const off = await begin(w);
    const name = naming(w, w.w);
    const renamed = w.session.rename(w.w, 'W2');

    await calm();
    expect(sign(w), 'Y is on its way').toBe(true);

    await off();
    await arrive(name, 'the name of W');

    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    expect(w.open()).toBe(w.x);
    const told = w.now().notice?.kind ?? null;

    if (notice !== null) {
      expect(told).toBe(notice);
    }

    name.release();
    await calm();
    expect((await renamed).ok).toBe(true);
    expect(w.now()).toMatchObject({ isBusy: false, isSwitching: false, leaveQuestion: null });
    expect(w.now().notice?.kind ?? null, 'what failed stays said').toBe(told);
    expect(w.open()).toBe(w.x);
    expect((await w.onDisk()).join()).toBe('X,Y,W2,V');
    expect(signs(w), 'once on, once off').toEqual([true, false]);
  });
});

describe('S-2: something else is on its way, the sign stays', () => {
  const ROWS: [
    string,
    (w: Four) => Promise<{ off: Off; name: string; late?(): void; after?(): void }>,
  ][] = [
    [
      'Y is chosen again',
      async (w) => ({
        off: await deletion(w),
        name: w.w,
        after: () => {
          w.session.select(w.y);
          w.session.select(w.y);
        },
      }),
    ],
    [
      'the deletion of X waits, nothing chosen',
      async (w) => ({ off: await deletion(w, null), name: w.w }),
    ],
    // W is chosen and Y takes the place of X, so the two cannot be mixed up
    [
      'the deletion of X waits, W chosen',
      async (w) => ({ off: await deletion(w, w.w), name: w.y }),
    ],
    [
      'the deletion of X waits, W chosen after it was confirmed',
      async (w) => ({
        off: await deletion(w, null),
        name: w.y,
        late: () => w.session.select(w.w),
      }),
    ],
    [
      'X is being written, W chosen, the deletion of X waits; "Cancel"',
      async (w) => ({ off: await slowX(w, w.w), name: w.y }),
    ],
  ];

  it.each(ROWS)('%s', async (what, begin) => {
    const w = await four();
    const { off, name, late, after } = await begin(w);
    const gate = naming(w, name);

    void w.session.rename(name, 'N');

    if (what.includes('waits')) {
      void w.session.remove(w.x);
    }

    late?.();
    await off();
    await arrive(gate, 'the name');
    after?.();
    const from = w.seen.length;

    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: true });
    expect(w.open()).toBe(w.x);
    w.disk.log.length = 0;
    gate.release();
    await calm();
    const early = w.seen.slice(from).filter((s) => s.session?.schemaId === w.x);

    expect(early.length).toBeGreaterThan(0);
    expect(new Set(early.map((s) => s.isSwitching)), 'never off over X').toEqual(new Set([true]));
    expect(w.open()).toBe(w.y);
    expect(w.now()).toMatchObject({ isBusy: false, isSwitching: false, isMissed: false });
    const read = w.disk.log.filter(
      (c) => c.op === 'readText' && c.path.endsWith(w.fileOf[w.y]!),
    ).length;

    if (after) {
      expect(read, 'chosen twice, read once').toBe(1);
    }
  });
});

describe('S-2: "To the projects" while the deletion of X waits (F-1)', () => {
  it.each([
    ['done', null],
    ['refused', null],
    ['done', 'W'],
    ['refused', 'W'],
  ] as const)('the deletion of V is %s, chosen before: %s', async (ending, chosen) => {
    const w = await four();
    const gate = list(w);

    void w.session.remove(w.v);
    await arrive(gate, 'the deletion of V');

    if (chosen !== null) {
      w.session.select(w.w);
    }

    const name = naming(w, w.y);

    void w.session.rename(w.y, 'Y2');
    void w.session.remove(w.x);
    w.session.leave();
    expect(sign(w), 'at the press').toBe(true);

    if (ending === 'refused') {
      gate.fail();
    } else {
      gate.release();
    }

    await arrive(name, 'the name of Y');
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: true });
    // "Export": the way to the projects is off, the neighbour is on its way as before
    somethingBegun();
    const from = w.seen.length;

    name.release();
    await calm();
    const early = w.seen.slice(from).filter((s) => s.session?.schemaId === w.x);

    expect(new Set(early.map((s) => s.isSwitching)), 'never off over X').toEqual(new Set([true]));
    expect(signs(w)).toEqual([true, false]);
    expect(w.open()).toBe(w.y);
    expect(w.now()).toMatchObject({ isBusy: false, isSwitching: false, isMissed: false });
    expect(w.onLeave).not.toHaveBeenCalled();
  });

  it('nothing is to be deleted: "To the projects" calls the chosen one off, the sign goes', async () => {
    const w = await four();
    const off = await deletion(w);

    w.session.leave();
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    await off();
    await calm();
    expect(w.open()).toBe(w.x);
  });
});

describe('S-4: the export stands over X, the queue goes on', () => {
  it.each(['a name', 'a refused name', 'a deletion'] as const)('%s', async (step) => {
    const w = await four();
    const off = await deletion(w);
    const gate = step === 'a deletion' ? w.stop('remove', w.fileOf[w.w]!) : naming(w, w.w);
    const done = step === 'a deletion' ? w.session.remove(w.w) : w.session.rename(w.w, 'W2');

    await off();
    await arrive(gate, step);
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    somethingBegun();
    const close = w.session.holdOpen!();
    const from = w.seen.length;
    const over = w.now().session;

    if (step === 'a refused name') {
      gate.fail();
    } else {
      gate.release();
    }

    await calm();
    expect((await done).ok).toBe(step !== 'a refused name');
    expect(w.seen.length).toBeGreaterThan(from);
    expect(new Set(w.seen.slice(from).map((s) => s.isSwitching))).toEqual(new Set([false]));
    expect(w.now().session, 'the same sheet').toBe(over);
    expect(w.now().isBusy).toBe(false);
    expect(w.now().notice?.kind).toBe(step === 'a refused name' ? 'rename' : 'delete');
    const left = { 'a name': 'X,Y,W2,V', 'a refused name': 'X,Y,W,V', 'a deletion': 'X,Y,V' };

    expect((await w.onDisk()).join()).toBe(left[step]);
    close();
  });
});

describe('S-5: Y cannot be read, the name of W is being written', () => {
  it.each([false, true])('V chosen after Y: %s', async (third) => {
    const w = await four();
    const read = w.stop('readText', w.fileOf[w.y]!);

    w.session.select(w.y);
    await arrive(read, 'the read of Y');
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');

    if (third) {
      w.session.select(w.v);
    }

    read.fail();
    await arrive(name, 'the name of W');
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: third });
    expect(w.now().notice).toMatchObject({ kind: 'load', name: 'Y' });
    const from = w.seen.length;

    name.release();
    await calm();
    const early = w.seen.slice(from).filter((s) => s.session?.schemaId === w.x);

    expect(new Set(early.map((s) => s.isSwitching))).toEqual(new Set(third ? [true] : [false]));
    expect(w.now()).toMatchObject({ isBusy: false, isSwitching: false, isMissed: !third });
    expect(w.open()).toBe(third ? w.v : w.x);
    expect((await w.onDisk()).join()).toBe('X,Y,W2,V');
  });
});

describe('S-6: the disk is asked for the same, in the same order', () => {
  const run = async (press: 'nothing' | 'export' | 'leave') => {
    const w = await four();
    const off = await deletion(w);
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');
    await off();
    await arrive(name, 'the name of W');

    if (press === 'export') {
      somethingBegun();
      w.session.holdOpen!();
    }

    if (press === 'leave') {
      w.session.leave();
    }

    expect(w.onLeave).not.toHaveBeenCalled();
    name.release();
    await calm();

    return { w, calls: w.disk.log.map((c) => `${c.op} ${c.path}`) };
  };

  it.each(['export', 'leave'] as const)('%s', async (press) => {
    const { calls } = await run('nothing');
    const { w, calls: now } = await run(press);
    const plain = (all: string[], of: Four) =>
      all.map((c) =>
        Object.entries(of.fileOf).reduce((t, [, f]) => t.replace(f, f.slice(0, 9)), c),
      );

    expect(plain(now, w)).toEqual(plain(calls, w));
    expect(w.disk.writesOf(w.fileOf[w.w]!)).toBe(1);
    expect(w.onLeave).toHaveBeenCalledTimes(press === 'leave' ? 1 : 0);
    expect(w.open()).toBe(w.x);
    expect(w.now().isBusy).toBe(false);
  });
});

describe('beyond the scenarios', () => {
  it('Y, then W chosen, the deletion fails before both: nothing is on its way', async () => {
    const w = await four();
    const off = await deletion(w);

    w.session.select(w.w);
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');
    await off();
    await arrive(name, 'the name');
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    name.release();
    await calm();
    expect(w.open()).toBe(w.x);
    expect(signs(w)).toEqual([true, false]);
  });

  it('Y chosen again after the failure, and the name fails too: off again', async () => {
    const w = await four();
    const off = await deletion(w);
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');
    const last = naming(w, w.v);

    void w.session.rename(w.v, 'V2');
    await off();
    await arrive(name, 'the name of W');
    w.session.select(w.y);
    expect(sign(w)).toBe(true);
    name.fail();
    await arrive(last, 'the name of V');
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    last.release();
    await calm();
    expect(w.open()).toBe(w.x);
    expect((await w.onDisk()).join()).toBe('X,Y,W,V2');
  });

  it('"Save", V chosen while X is written, the write fails: V is off as well', async () => {
    const w = await four({ autosave: false });

    w.edit('M');
    w.session.select(w.y);
    const gate = w.stop('writeText', w.fileOf[w.x]!);

    w.session.answerLeave('save');
    await arrive(gate, 'the write of X');
    w.session.select(w.v);
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');
    expect(sign(w)).toBe(true);
    w.disk.failOn('writeText', w.fileOf[w.x]!);
    gate.fail();
    await arrive(name, 'the name of W');
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    name.release();
    await calm();
    expect(w.open()).toBe(w.x);
    expect(w.now().leaveQuestion).toBeNull();
  });

  it('a reversal refused with Y and then V chosen: both are off', async () => {
    const w = await four();
    const off = reversal(w, () => {
      w.session.select(w.y);
      w.session.select(w.v);
    });
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');
    await off();
    await arrive(name, 'the name of W');
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    name.release();
    await calm();
    expect(w.open()).toBe(w.x);
  });

  it('a reversal refused while Y still waits behind the name of W: Y is off at once', async () => {
    const w = await four();
    const off = reversal(w, () => undefined);
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');
    await arrive(name, 'the name of W');
    w.session.select(w.y);
    expect(sign(w)).toBe(true);
    await off();
    await calm();
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    name.release();
    await calm();
    expect(w.open()).toBe(w.x);
    expect(signs(w)).toEqual([true, false]);
  });

  it('the window is closed over the question in the queue: Y is off, the queue goes on', async () => {
    const w = await four();

    w.edit('M');
    const gate = w.stop('writeText', w.fileOf[w.x]!);

    void w.session.unsavedWork.save();
    await arrive(gate, 'the write of X');
    w.session.select(w.y);
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');
    w.disk.failOn('writeText', w.fileOf[w.x]!);
    gate.fail();
    await arrive(name, 'the name of W');
    expect(w.now().leaveQuestion).not.toBeNull();
    void w.session.unsavedWork.flush();
    await calm();
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: false, leaveQuestion: null });
    name.release();
    await calm();
    expect(w.open()).toBe(w.x);
    expect((await w.onDisk()).join()).toBe('X,Y,W2,V');
  });

  it.each([false, true])('X is still being read; its deletion waits: %s', async (goes) => {
    const w = await four();
    const session = createProjectSession({
      storage: w.disk,
      initial: w.now().project,
      isAutosaveOn: () => true,
      onLeave: () => undefined,
    });
    const now = () => session.getSnapshot();
    const first = w.stop('readText', w.fileOf[w.x]!);

    session.start();
    await arrive(first, 'the read of X');
    const gate = list(w);

    void session.remove(w.v);
    await arrive(gate, 'the deletion of V');
    session.select(w.w);
    const name = naming(w, w.y);

    void session.rename(w.y, 'Y2');

    if (goes) {
      void session.remove(w.x);
    }

    expect(now().isSwitching).toBe(true);
    gate.fail();
    await arrive(name, 'the name of Y');
    expect(now()).toMatchObject({ isBusy: true, isSwitching: goes, session: null });
    first.release();
    name.release();
    await calm();
    expect(now().session?.schemaId).toBe(goes ? w.y : w.x);
    expect(now()).toMatchObject({ isBusy: false, isSwitching: false });
  });
});

/** Y is being read by the way out to it. */
const readingY = async () => {
  const w = await four();
  const read = w.stop('readText', w.fileOf[w.y]!);

  w.session.select(w.y);
  await arrive(read, 'the read of Y');

  return { w, read };
};

const readsOfY = (w: Four) =>
  w.disk.log.filter((c) => c.op === 'readText' && c.path.endsWith(w.fileOf[w.y]!)).length;

describe('F-3: "To the projects" while the chosen schema is already being read', () => {
  it('then "Export": the sign stands until Y opens', async () => {
    const { w, read } = await readingY();

    w.session.leave();
    somethingBegun();
    expect(sign(w)).toBe(true);
    read.release();
    await calm();
    expect(w.open(), 'Y is opened all the same').toBe(w.y);
    expect(w.onLeave).not.toHaveBeenCalled();
    expect(signs(w)).toEqual([true, false]);
  });

  it('the deletion of Y waits behind a name: the sign stands over Y', async () => {
    const { w, read } = await readingY();
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');
    void w.session.remove(w.y);
    w.session.leave();
    somethingBegun();
    read.release();
    await arrive(name, 'the name of W');
    expect(w.open()).toBe(w.y);
    expect(w.now()).toMatchObject({ isBusy: true, isSwitching: true });
    name.release();
    await calm();
    expect(w.open(), 'the neighbour').not.toBe(w.y);
    expect(sign(w)).toBe(false);
  });

  it('nothing else: Y opens, then the projects, once', async () => {
    const { w, read } = await readingY();

    w.session.leave();
    expect(sign(w), 'Y is still on its way').toBe(true);
    expect(w.onLeave).not.toHaveBeenCalled();
    read.release();
    await calm();
    expect(w.seen.some((s) => s.session?.schemaId === w.y)).toBe(true);
    expect(w.onLeave).toHaveBeenCalledTimes(1);
    expect(sign(w)).toBe(false);
  });

  it('Y clicked again: the way to the projects is off, Y is read once', async () => {
    const { w, read } = await readingY();

    w.session.leave();
    w.session.select(w.y);
    expect(sign(w)).toBe(true);
    read.release();
    await calm();
    expect(w.open()).toBe(w.y);
    expect(w.onLeave).not.toHaveBeenCalled();
    expect(readsOfY(w)).toBe(1);
    expect(signs(w)).toEqual([true, false]);
  });
});

describe('the chosen schema is deleted before its turn (SSD-959)', () => {
  it('V chosen while Y is read, V deleted: passed over, the sign stands until Y, then off', async () => {
    const { w, read } = await readingY();

    w.session.select(w.v);
    const from = w.seen.length - 1;
    const gate = list(w);

    void w.session.remove(w.v);
    somethingBegun();
    read.release();
    await arrive(gate, 'the deletion of V');
    expect(w.open()).toBe(w.y);
    gate.release();
    await calm();
    expect(w.open()).toBe(w.y);
    expect(w.now()).toMatchObject({
      isBusy: false,
      isSwitching: false,
      isMissed: false,
      notice: null,
    });
    const overX = w.seen.slice(from).filter((s) => s.session?.schemaId === w.x);

    expect(new Set(overX.map((s) => s.isSwitching)), 'never off over X').toEqual(new Set([true]));
  });

  it('Y deleted under the question of X, "Don\'t save": passed over, the sign goes', async () => {
    const w = await four({ autosave: false });

    w.edit('M');
    w.session.select(w.y);
    expect(w.now().leaveQuestion).not.toBeNull();
    const removed = w.session.remove(w.y);

    await calm();
    w.session.answerLeave('discard');
    await calm();
    expect((await removed).ok).toBe(true);
    expect((await w.onDisk()).join()).toBe('X,W,V');
    expect(w.open()).toBe(w.x);
    expect(w.now()).toMatchObject({
      isBusy: false,
      isSwitching: false,
      isMissed: false,
      notice: null,
    });
    expect(w.now().leaveQuestion).toBeNull();
  });
  it('Y deleted under the question, "Save", "To the projects", "Export": passed over, the sign goes', async () => {
    const w = await four({ autosave: false });

    w.edit('M');
    w.session.select(w.y);
    expect(w.now().leaveQuestion).not.toBeNull();
    const removed = w.session.remove(w.y);

    await calm();
    expect((await removed).ok).toBe(true);
    const gate = w.stop('writeText', w.fileOf[w.x]!);

    w.session.answerLeave('save');
    await arrive(gate, 'the write of X');
    w.session.leave();
    somethingBegun();
    const name = naming(w, w.w);

    void w.session.rename(w.w, 'W2');
    expect(sign(w), 'X is still being written').toBe(true);
    gate.release();
    await arrive(name, 'the name of W');
    expect(w.open()).toBe(w.x);
    expect(w.now()).toMatchObject({
      isBusy: true,
      isSwitching: false,
      isMissed: false,
      notice: null,
    });
    name.release();
    await calm();
    expect(w.open()).toBe(w.x);
    expect(w.now()).toMatchObject({
      isBusy: false,
      isSwitching: false,
      isMissed: false,
      notice: null,
    });
    expect(w.onLeave).not.toHaveBeenCalled();
    expect((await w.onDisk()).join()).toBe('X,W2,V');
  });
});

describe('"To the projects" while X is written by the answer "Save" (SSD-959)', () => {
  const saving = async () => {
    const w = await four({ autosave: false });

    w.edit('M');
    w.session.select(w.y);
    const gate = w.stop('writeText', w.fileOf[w.x]!);

    w.session.answerLeave('save');
    await arrive(gate, 'the write of X');
    w.session.leave();

    return { w, gate };
  };

  it('saved: Y opens, then the projects, once', async () => {
    const { w, gate } = await saving();

    expect(sign(w)).toBe(true);
    gate.release();
    await calm();
    expect(w.seen.some((s) => s.session?.schemaId === w.y)).toBe(true);
    expect(w.onLeave).toHaveBeenCalledTimes(1);
    expect(sign(w)).toBe(false);
  });
  it('saved, "Export": the sign stands until Y opens', async () => {
    const { w, gate } = await saving();

    somethingBegun();
    expect(sign(w)).toBe(true);
    gate.release();
    await calm();
    expect(w.open()).toBe(w.y);
    expect(w.onLeave).not.toHaveBeenCalled();
    expect(signs(w)).toEqual([true, false]);
  });
  it('the write fails: Y is off, the sign goes, the projects are not gone to', async () => {
    const { w, gate } = await saving();

    w.disk.failOn('writeText', w.fileOf[w.x]!);
    gate.fail();
    await calm();

    if (w.now().leaveQuestion !== null) {
      w.session.answerLeave('cancel');
    }

    await calm();
    expect(w.open()).toBe(w.x);
    expect(w.onLeave).not.toHaveBeenCalled();
    expect(w.now()).toMatchObject({ isBusy: false, isSwitching: false, isMissed: true });
  });
  it('X written by itself fails, "Cancel": the sign goes', async () => {
    const w = await four();
    const off = await slowX(w);

    w.session.leave();
    await off();
    await calm();
    expect(w.open()).toBe(w.x);
    expect(w.onLeave).not.toHaveBeenCalled();
    expect(w.now()).toMatchObject({ isBusy: false, isSwitching: false, leaveQuestion: null });
  });
});

describe('the window of the app is closed while Y is read (SSD-959)', () => {
  it('Y opens, nothing hangs', async () => {
    const { w, read } = await readingY();
    let flushed = false;

    void w.session.unsavedWork.flush().then(() => (flushed = true));
    read.release();
    await calm();
    expect(flushed).toBe(true);
    expect(w.open()).toBe(w.y);
    expect(w.now()).toMatchObject({ isBusy: false, isSwitching: false, leaveQuestion: null });
  });
});

describe('a third one chosen while Y is read, then "To the projects" (SSD-959)', () => {
  it('V is off, Y is still on its way, nothing is missed when it opens', async () => {
    const { w, read } = await readingY();

    w.session.select(w.v);
    w.session.leave();
    somethingBegun();
    expect(sign(w)).toBe(true);
    read.release();
    await calm();
    expect(w.open()).toBe(w.y);
    expect(w.now()).toMatchObject({ isBusy: false, isSwitching: false, isMissed: false });
    expect(w.onLeave).not.toHaveBeenCalled();
  });
});
