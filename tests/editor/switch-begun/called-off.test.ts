// Through the session: the sign "a schema is on its way" (`isSwitching`) goes the very moment the choice is called
// off, unless something else is on its way. The window "Export" itself: called-off.test.tsx here and
// tests/e2e/save/called-off.spec.ts; random runs: tests/editor/turn.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectSession, somethingBegun } from '@/features/editor/screen/project-session';
import { arrive, calm, four, type Four } from '@tests/editor/turn/support';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function sign(world: Four) {
  return world.now().isSwitching ?? false;
}

function signs(world: Four) {
  return world.seen
    .map((state) => state.isSwitching ?? false)
    .filter((isSwitching, i, all) => isSwitching !== (all[i - 1] ?? false));
}

/** The first write of the file of a schema stops: its name is being written. */
function naming(world: Four, id: string) {
  return world.stop('writeText', world.fileOf[id]!);
}

function list(world: Four) {
  return world.stop('writeText', 'project.json');
}

/** What was begun, and what calls the choice off. */
type Off = () => Promise<void> | void;

async function deletion(world: Four, choose: string | null = world.y): Promise<Off> {
  const gate = list(world);

  void world.session.remove(world.v);
  await arrive(gate, 'the deletion of V');

  if (choose !== null) {
    world.session.select(choose);
  }

  return () => gate.fail();
}

async function slowX(world: Four, choose = world.y): Promise<Off> {
  world.edit('M');
  const gate = world.stop('writeText', world.fileOf[world.x]!);

  void world.session.unsavedWork.save();
  await arrive(gate, 'the write of X');
  world.session.select(choose);

  return async () => {
    world.disk.failOn('writeText', world.fileOf[world.x]!);
    gate.fail();
    await calm();
    expect(world.now().leaveQuestion, 'X is asked about').not.toBeNull();
    world.session.answerLeave('cancel');
  };
}

function reversal(world: Four, first: () => void): Off {
  let end: (value: never) => void = () => {};
  const { trackReversal } = world.now().session as unknown as {
    trackReversal(done: Promise<never>): void;
  };

  trackReversal(
    new Promise((resolve) => {
      end = resolve;
    }),
  );

  first();
  const notice = { kind: 'reverseBlocked', path: 'c.json' };

  return () => end({ notice, isRefused: true, isUntold: true } as never);
}

describe('S-1: the sign goes at once, the queue goes on', () => {
  interface SignCase {
    notice: string | null;
    begin: (world: Four) => Promise<Off> | Off;
    autosave?: boolean;
  }

  const ROWS: [string, SignCase][] = [
    [
      'V is being deleted, Y chosen; the deletion fails',
      { notice: 'delete', begin: (world) => deletion(world) },
    ],
    [
      'X is being written, Y chosen; the write fails, "Cancel"',
      { notice: null, begin: (world) => slowX(world) },
    ],
    [
      'V is being renamed, Y chosen; the name fails',
      {
        notice: 'rename',
        begin: async (world) => {
          const gate = naming(world, world.v);

          void world.session.rename(world.v, 'V2');
          await arrive(gate, 'the name of V');
          world.session.select(world.y);

          return () => gate.fail();
        },
      },
    ],
    [
      'an edge of X is being reversed, Y chosen; the reversal is refused',
      {
        notice: 'reverseBlocked',
        begin: (world) => reversal(world, () => world.session.select(world.y)),
      },
    ],
    [
      'X is not saved, Y chosen, "Save"; the write fails',
      {
        notice: 'unsaved',
        begin: async (world) => {
          world.edit('M');
          world.session.select(world.y);
          expect(world.now().leaveQuestion).not.toBeNull();
          const gate = world.stop('writeText', world.fileOf[world.x]!);

          world.session.answerLeave('save');
          await arrive(gate, 'the write of X');

          return () => {
            world.disk.failOn('writeText', world.fileOf[world.x]!);
            gate.fail();
          };
        },
        autosave: false,
      },
    ],
    [
      'X itself is being deleted; the deletion fails',
      {
        notice: 'delete',
        begin: async (world) => {
          const gate = list(world);

          void world.session.remove(world.x);
          await arrive(gate, 'the deletion of X');

          return () => gate.fail();
        },
      },
    ],
    [
      'Zulu is being created, Y chosen; the creation fails',
      {
        notice: 'create',
        begin: async (world) => {
          const gate = list(world);

          void world.session.create('Zulu');
          await arrive(gate, 'the creation');
          world.session.select(world.y);

          return () => gate.fail();
        },
      },
    ],
  ];

  it.each(ROWS)('%s', async (_title, { notice, begin, autosave = true }) => {
    const world = await four({ autosave });
    const off = await begin(world);
    const name = naming(world, world.w);
    const renamed = world.session.rename(world.w, 'W2');

    await calm();
    expect(sign(world), 'Y is on its way').toBe(true);

    await off();
    await arrive(name, 'the name of W');

    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    expect(world.open()).toBe(world.x);
    const told = world.now().notice?.kind ?? null;

    if (notice !== null) {
      expect(told).toBe(notice);
    }

    name.release();
    await calm();
    expect((await renamed).ok).toBe(true);
    expect(world.now()).toMatchObject({ isBusy: false, isSwitching: false, leaveQuestion: null });
    expect(world.now().notice?.kind ?? null, 'what failed stays said').toBe(told);
    expect(world.open()).toBe(world.x);
    expect((await world.onDisk()).join()).toBe('X,Y,W2,V');
    expect(signs(world), 'once on, once off').toEqual([true, false]);
  });
});

describe('S-2: something else is on its way, the sign stays', () => {
  const ROWS: [
    string,
    (world: Four) => Promise<{ off: Off; name: string; late?(): void; after?(): void }>,
  ][] = [
    [
      'Y is chosen again',
      async (world) => ({
        off: await deletion(world),
        name: world.w,
        after: () => {
          world.session.select(world.y);
          world.session.select(world.y);
        },
      }),
    ],
    [
      'the deletion of X waits, nothing chosen',
      async (world) => ({ off: await deletion(world, null), name: world.w }),
    ],
    // W is chosen and Y takes the place of X, so the two cannot be mixed up
    [
      'the deletion of X waits, W chosen',
      async (world) => ({ off: await deletion(world, world.w), name: world.y }),
    ],
    [
      'the deletion of X waits, W chosen after it was confirmed',
      async (world) => ({
        off: await deletion(world, null),
        name: world.y,
        late: () => world.session.select(world.w),
      }),
    ],
    [
      'X is being written, W chosen, the deletion of X waits; "Cancel"',
      async (world) => ({ off: await slowX(world, world.w), name: world.y }),
    ],
  ];

  it.each(ROWS)('%s', async (what, begin) => {
    const world = await four();
    const { off, name, late, after } = await begin(world);
    const gate = naming(world, name);

    void world.session.rename(name, 'N');

    if (what.includes('waits')) {
      void world.session.remove(world.x);
    }

    late?.();
    await off();
    await arrive(gate, 'the name');
    after?.();
    const from = world.seen.length;

    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: true });
    expect(world.open()).toBe(world.x);
    world.disk.log.length = 0;
    gate.release();
    await calm();
    const early = world.seen.slice(from).filter((state) => state.session?.schemaId === world.x);

    expect(early.length).toBeGreaterThan(0);
    expect(new Set(early.map((state) => state.isSwitching)), 'never off over X').toEqual(
      new Set([true]),
    );
    expect(world.open()).toBe(world.y);
    expect(world.now()).toMatchObject({ isBusy: false, isSwitching: false, isMissed: false });
    const read = world.disk.log.filter(
      (call) => call.op === 'readText' && call.path.endsWith(world.fileOf[world.y]!),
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
    const world = await four();
    const gate = list(world);

    void world.session.remove(world.v);
    await arrive(gate, 'the deletion of V');

    if (chosen !== null) {
      world.session.select(world.w);
    }

    const name = naming(world, world.y);

    void world.session.rename(world.y, 'Y2');
    void world.session.remove(world.x);
    world.session.leave();
    expect(sign(world), 'at the press').toBe(true);

    if (ending === 'refused') {
      gate.fail();
    } else {
      gate.release();
    }

    await arrive(name, 'the name of Y');
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: true });
    // "Export": the way to the projects is off, the neighbour is on its way as before
    somethingBegun();
    const from = world.seen.length;

    name.release();
    await calm();
    const early = world.seen.slice(from).filter((state) => state.session?.schemaId === world.x);

    expect(new Set(early.map((state) => state.isSwitching)), 'never off over X').toEqual(
      new Set([true]),
    );
    expect(signs(world)).toEqual([true, false]);
    expect(world.open()).toBe(world.y);
    expect(world.now()).toMatchObject({ isBusy: false, isSwitching: false, isMissed: false });
    expect(world.onLeave).not.toHaveBeenCalled();
  });

  it('nothing is to be deleted: "To the projects" calls the chosen one off, the sign goes', async () => {
    const world = await four();
    const off = await deletion(world);

    world.session.leave();
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    await off();
    await calm();
    expect(world.open()).toBe(world.x);
  });
});

describe('S-4: the export stands over X, the queue goes on', () => {
  it.each(['a name', 'a refused name', 'a deletion'] as const)('%s', async (step) => {
    const world = await four();
    const off = await deletion(world);
    const gate =
      step === 'a deletion' ? world.stop('remove', world.fileOf[world.w]!) : naming(world, world.w);
    const done =
      step === 'a deletion' ? world.session.remove(world.w) : world.session.rename(world.w, 'W2');

    await off();
    await arrive(gate, step);
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    somethingBegun();
    const close = world.session.holdOpen!();
    const from = world.seen.length;
    const over = world.now().session;

    if (step === 'a refused name') {
      gate.fail();
    } else {
      gate.release();
    }

    await calm();
    expect((await done).ok).toBe(step !== 'a refused name');
    expect(world.seen.length).toBeGreaterThan(from);
    expect(new Set(world.seen.slice(from).map((state) => state.isSwitching))).toEqual(
      new Set([false]),
    );
    expect(world.now().session, 'the same sheet').toBe(over);
    expect(world.now().isBusy).toBe(false);
    expect(world.now().notice?.kind).toBe(step === 'a refused name' ? 'rename' : 'delete');
    const left = { 'a name': 'X,Y,W2,V', 'a refused name': 'X,Y,W,V', 'a deletion': 'X,Y,V' };

    expect((await world.onDisk()).join()).toBe(left[step]);
    close();
  });
});

describe('S-5: Y cannot be read, the name of W is being written', () => {
  it.each([false, true])('V chosen after Y: %s', async (isThirdChosen) => {
    const world = await four();
    const read = world.stop('readText', world.fileOf[world.y]!);

    world.session.select(world.y);
    await arrive(read, 'the read of Y');
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');

    if (isThirdChosen) {
      world.session.select(world.v);
    }

    read.fail();
    await arrive(name, 'the name of W');
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: isThirdChosen });
    expect(world.now().notice).toMatchObject({ kind: 'load', name: 'Y' });
    const from = world.seen.length;

    name.release();
    await calm();
    const early = world.seen.slice(from).filter((state) => state.session?.schemaId === world.x);

    expect(new Set(early.map((state) => state.isSwitching))).toEqual(
      new Set(isThirdChosen ? [true] : [false]),
    );
    expect(world.now()).toMatchObject({
      isBusy: false,
      isSwitching: false,
      isMissed: !isThirdChosen,
    });
    expect(world.open()).toBe(isThirdChosen ? world.v : world.x);
    expect((await world.onDisk()).join()).toBe('X,Y,W2,V');
  });
});

function withShortFiles(entry: string, of: Four) {
  let text = entry;

  for (const [, file] of Object.entries(of.fileOf)) {
    text = text.replace(file, file.slice(0, 9));
  }

  return text;
}

describe('S-6: the disk is asked for the same, in the same order', () => {
  const run = async (press: 'nothing' | 'export' | 'leave') => {
    const world = await four();
    const off = await deletion(world);
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');
    await off();
    await arrive(name, 'the name of W');

    if (press === 'export') {
      somethingBegun();
      world.session.holdOpen!();
    }

    if (press === 'leave') {
      world.session.leave();
    }

    expect(world.onLeave).not.toHaveBeenCalled();
    name.release();
    await calm();

    return { world, calls: world.disk.log.map((call) => `${call.op} ${call.path}`) };
  };

  it.each(['export', 'leave'] as const)('%s', async (press) => {
    const { calls } = await run('nothing');
    const { world, calls: now } = await run(press);
    const plain = (all: string[], of: Four) => all.map((entry) => withShortFiles(entry, of));

    expect(plain(now, world)).toEqual(plain(calls, world));
    expect(world.disk.writesOf(world.fileOf[world.w]!)).toBe(1);
    expect(world.onLeave).toHaveBeenCalledTimes(press === 'leave' ? 1 : 0);
    expect(world.open()).toBe(world.x);
    expect(world.now().isBusy).toBe(false);
  });
});

describe('beyond the scenarios', () => {
  it('Y, then W chosen, the deletion fails before both: nothing is on its way', async () => {
    const world = await four();
    const off = await deletion(world);

    world.session.select(world.w);
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');
    await off();
    await arrive(name, 'the name');
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    name.release();
    await calm();
    expect(world.open()).toBe(world.x);
    expect(signs(world)).toEqual([true, false]);
  });

  it('Y chosen again after the failure, and the name fails too: off again', async () => {
    const world = await four();
    const off = await deletion(world);
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');
    const last = naming(world, world.v);

    void world.session.rename(world.v, 'V2');
    await off();
    await arrive(name, 'the name of W');
    world.session.select(world.y);
    expect(sign(world)).toBe(true);
    name.fail();
    await arrive(last, 'the name of V');
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    last.release();
    await calm();
    expect(world.open()).toBe(world.x);
    expect((await world.onDisk()).join()).toBe('X,Y,W,V2');
  });

  it('"Save", V chosen while X is written, the write fails: V is off as well', async () => {
    const world = await four({ autosave: false });

    world.edit('M');
    world.session.select(world.y);
    const gate = world.stop('writeText', world.fileOf[world.x]!);

    world.session.answerLeave('save');
    await arrive(gate, 'the write of X');
    world.session.select(world.v);
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');
    expect(sign(world)).toBe(true);
    world.disk.failOn('writeText', world.fileOf[world.x]!);
    gate.fail();
    await arrive(name, 'the name of W');
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    name.release();
    await calm();
    expect(world.open()).toBe(world.x);
    expect(world.now().leaveQuestion).toBeNull();
  });

  it('a reversal refused with Y and then V chosen: both are off', async () => {
    const world = await four();
    const off = reversal(world, () => {
      world.session.select(world.y);
      world.session.select(world.v);
    });
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');
    await off();
    await arrive(name, 'the name of W');
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    name.release();
    await calm();
    expect(world.open()).toBe(world.x);
  });

  it('a reversal refused while Y still waits behind the name of W: Y is off at once', async () => {
    const world = await four();
    const off = reversal(world, () => undefined);
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');
    await arrive(name, 'the name of W');
    world.session.select(world.y);
    expect(sign(world)).toBe(true);
    await off();
    await calm();
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: false, isMissed: true });
    name.release();
    await calm();
    expect(world.open()).toBe(world.x);
    expect(signs(world)).toEqual([true, false]);
  });

  it('the window is closed over the question in the queue: Y is off, the queue goes on', async () => {
    const world = await four();

    world.edit('M');
    const gate = world.stop('writeText', world.fileOf[world.x]!);

    void world.session.unsavedWork.save();
    await arrive(gate, 'the write of X');
    world.session.select(world.y);
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');
    world.disk.failOn('writeText', world.fileOf[world.x]!);
    gate.fail();
    await arrive(name, 'the name of W');
    expect(world.now().leaveQuestion).not.toBeNull();
    void world.session.unsavedWork.flush();
    await calm();
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: false, leaveQuestion: null });
    name.release();
    await calm();
    expect(world.open()).toBe(world.x);
    expect((await world.onDisk()).join()).toBe('X,Y,W2,V');
  });

  it.each([false, true])(
    'X is still being read; its deletion waits: %s',
    async (isDeletionWaiting) => {
      const world = await four();
      const session = createProjectSession({
        storage: world.disk,
        initial: world.now().project,
        isAutosaveOn: () => true,
        onLeave: () => undefined,
      });
      const now = () => session.getSnapshot();
      const first = world.stop('readText', world.fileOf[world.x]!);

      session.start();
      await arrive(first, 'the read of X');
      const gate = list(world);

      void session.remove(world.v);
      await arrive(gate, 'the deletion of V');
      session.select(world.w);
      const name = naming(world, world.y);

      void session.rename(world.y, 'Y2');

      if (isDeletionWaiting) {
        void session.remove(world.x);
      }

      expect(now().isSwitching).toBe(true);
      gate.fail();
      await arrive(name, 'the name of Y');
      expect(now()).toMatchObject({ isBusy: true, isSwitching: isDeletionWaiting, session: null });
      first.release();
      name.release();
      await calm();
      expect(now().session?.schemaId).toBe(isDeletionWaiting ? world.y : world.x);
      expect(now()).toMatchObject({ isBusy: false, isSwitching: false });
    },
  );
});

async function readingY() {
  const world = await four();
  const read = world.stop('readText', world.fileOf[world.y]!);

  world.session.select(world.y);
  await arrive(read, 'the read of Y');

  return { world, read };
}

function readsOfY(world: Four) {
  return world.disk.log.filter(
    (call) => call.op === 'readText' && call.path.endsWith(world.fileOf[world.y]!),
  ).length;
}

describe('F-3: "To the projects" while the chosen schema is already being read', () => {
  it('then "Export": the sign stands until Y opens', async () => {
    const { world, read } = await readingY();

    world.session.leave();
    somethingBegun();
    expect(sign(world)).toBe(true);
    read.release();
    await calm();
    expect(world.open(), 'Y is opened all the same').toBe(world.y);
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(signs(world)).toEqual([true, false]);
  });

  it('the deletion of Y waits behind a name: the sign stands over Y', async () => {
    const { world, read } = await readingY();
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');
    void world.session.remove(world.y);
    world.session.leave();
    somethingBegun();
    read.release();
    await arrive(name, 'the name of W');
    expect(world.open()).toBe(world.y);
    expect(world.now()).toMatchObject({ isBusy: true, isSwitching: true });
    name.release();
    await calm();
    expect(world.open(), 'the neighbour').not.toBe(world.y);
    expect(sign(world)).toBe(false);
  });

  it('nothing else: Y opens, then the projects, once', async () => {
    const { world, read } = await readingY();

    world.session.leave();
    expect(sign(world), 'Y is still on its way').toBe(true);
    expect(world.onLeave).not.toHaveBeenCalled();
    read.release();
    await calm();
    expect(world.seen.some((state) => state.session?.schemaId === world.y)).toBe(true);
    expect(world.onLeave).toHaveBeenCalledTimes(1);
    expect(sign(world)).toBe(false);
  });

  it('Y clicked again: the way to the projects is off, Y is read once', async () => {
    const { world, read } = await readingY();

    world.session.leave();
    world.session.select(world.y);
    expect(sign(world)).toBe(true);
    read.release();
    await calm();
    expect(world.open()).toBe(world.y);
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(readsOfY(world)).toBe(1);
    expect(signs(world)).toEqual([true, false]);
  });
});

describe('the chosen schema is deleted before its turn (SSD-959)', () => {
  it('V chosen while Y is read, V deleted: passed over, the sign stands until Y, then off', async () => {
    const { world, read } = await readingY();

    world.session.select(world.v);
    const from = world.seen.length - 1;
    const gate = list(world);

    void world.session.remove(world.v);
    somethingBegun();
    read.release();
    await arrive(gate, 'the deletion of V');
    expect(world.open()).toBe(world.y);
    gate.release();
    await calm();
    expect(world.open()).toBe(world.y);
    expect(world.now()).toMatchObject({
      isBusy: false,
      isSwitching: false,
      isMissed: false,
      notice: null,
    });
    const overX = world.seen.slice(from).filter((state) => state.session?.schemaId === world.x);

    expect(new Set(overX.map((state) => state.isSwitching)), 'never off over X').toEqual(
      new Set([true]),
    );
  });

  it('Y deleted under the question of X, "Don\'t save": passed over, the sign goes', async () => {
    const world = await four({ autosave: false });

    world.edit('M');
    world.session.select(world.y);
    expect(world.now().leaveQuestion).not.toBeNull();
    const removed = world.session.remove(world.y);

    await calm();
    world.session.answerLeave('discard');
    await calm();
    expect((await removed).ok).toBe(true);
    expect((await world.onDisk()).join()).toBe('X,W,V');
    expect(world.open()).toBe(world.x);
    expect(world.now()).toMatchObject({
      isBusy: false,
      isSwitching: false,
      isMissed: false,
      notice: null,
    });
    expect(world.now().leaveQuestion).toBeNull();
  });

  it('Y deleted under the question, "Save", "To the projects", "Export": passed over, the sign goes', async () => {
    const world = await four({ autosave: false });

    world.edit('M');
    world.session.select(world.y);
    expect(world.now().leaveQuestion).not.toBeNull();
    const removed = world.session.remove(world.y);

    await calm();
    expect((await removed).ok).toBe(true);
    const gate = world.stop('writeText', world.fileOf[world.x]!);

    world.session.answerLeave('save');
    await arrive(gate, 'the write of X');
    world.session.leave();
    somethingBegun();
    const name = naming(world, world.w);

    void world.session.rename(world.w, 'W2');
    expect(sign(world), 'X is still being written').toBe(true);
    gate.release();
    await arrive(name, 'the name of W');
    expect(world.open()).toBe(world.x);
    expect(world.now()).toMatchObject({
      isBusy: true,
      isSwitching: false,
      isMissed: false,
      notice: null,
    });
    name.release();
    await calm();
    expect(world.open()).toBe(world.x);
    expect(world.now()).toMatchObject({
      isBusy: false,
      isSwitching: false,
      isMissed: false,
      notice: null,
    });
    expect(world.onLeave).not.toHaveBeenCalled();
    expect((await world.onDisk()).join()).toBe('X,W2,V');
  });
});

describe('"To the projects" while X is written by the answer "Save" (SSD-959)', () => {
  const saving = async () => {
    const world = await four({ autosave: false });

    world.edit('M');
    world.session.select(world.y);
    const gate = world.stop('writeText', world.fileOf[world.x]!);

    world.session.answerLeave('save');
    await arrive(gate, 'the write of X');
    world.session.leave();

    return { world, gate };
  };

  it('saved: Y opens, then the projects, once', async () => {
    const { world, gate } = await saving();

    expect(sign(world)).toBe(true);
    gate.release();
    await calm();
    expect(world.seen.some((state) => state.session?.schemaId === world.y)).toBe(true);
    expect(world.onLeave).toHaveBeenCalledTimes(1);
    expect(sign(world)).toBe(false);
  });

  it('saved, "Export": the sign stands until Y opens', async () => {
    const { world, gate } = await saving();

    somethingBegun();
    expect(sign(world)).toBe(true);
    gate.release();
    await calm();
    expect(world.open()).toBe(world.y);
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(signs(world)).toEqual([true, false]);
  });

  it('the write fails: Y is off, the sign goes, the projects are not gone to', async () => {
    const { world, gate } = await saving();

    world.disk.failOn('writeText', world.fileOf[world.x]!);
    gate.fail();
    await calm();

    if (world.now().leaveQuestion !== null) {
      world.session.answerLeave('cancel');
    }

    await calm();
    expect(world.open()).toBe(world.x);
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(world.now()).toMatchObject({ isBusy: false, isSwitching: false, isMissed: true });
  });

  it('X written by itself fails, "Cancel": the sign goes', async () => {
    const world = await four();
    const off = await slowX(world);

    world.session.leave();
    await off();
    await calm();
    expect(world.open()).toBe(world.x);
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(world.now()).toMatchObject({ isBusy: false, isSwitching: false, leaveQuestion: null });
  });
});

describe('the window of the app is closed while Y is read (SSD-959)', () => {
  it('Y opens, nothing hangs', async () => {
    const { world, read } = await readingY();
    let isFlushed = false;

    void world.session.unsavedWork.flush().then(() => {
      isFlushed = true;
    });

    read.release();
    await calm();
    expect(isFlushed).toBe(true);
    expect(world.open()).toBe(world.y);
    expect(world.now()).toMatchObject({ isBusy: false, isSwitching: false, leaveQuestion: null });
  });
});

describe('a third one chosen while Y is read, then "To the projects" (SSD-959)', () => {
  it('V is off, Y is still on its way, nothing is missed when it opens', async () => {
    const { world, read } = await readingY();

    world.session.select(world.v);
    world.session.leave();
    somethingBegun();
    expect(sign(world)).toBe(true);
    read.release();
    await calm();
    expect(world.open()).toBe(world.y);
    expect(world.now()).toMatchObject({ isBusy: false, isSwitching: false, isMissed: false });
    expect(world.onLeave).not.toHaveBeenCalled();
  });
});
