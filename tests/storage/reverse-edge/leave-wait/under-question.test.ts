// A save that runs while the question about unsaved changes is open.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  calm,
  closeWindow,
  countQuestions,
  direction,
  diskOf,
  go,
  leaveQuestionOf,
  reverse,
  timesDone,
  untilReal,
  WAYS,
  createWorld,
  type Point,
  type World,
} from '@tests/storage/reverse-edge/support';
import { openState } from '@tests/storage/reverse-edge/open-state';
import {
  STRAIGHT,
  REVERSED,
  HALF,
  snapshot,
  status,
  save,
  renameNode,
  nameInEditor,
  reasonPath,
  askedOver,
  expectHalfQuestion,
} from './way-out';

afterEach(() => vi.useRealTimers());

describe('"Don\'t save" after Ctrl+S under the open question', () => {
  const ends: [string, Point | null, 'held' | 'ended', typeof STRAIGHT][] = [
    ['goes through', null, 'held', REVERSED],
    ['fails at C', 'C', 'held', STRAIGHT],
    ['fails at C-stamp', 'C-stamp', 'held', HALF],
    ['fails at S', 'S', 'held', HALF],
    ['fails at S', 'S', 'ended', HALF],
  ];
  // The pair in words: the name of each test says where the direction goes
  const PAIR_LABELS = new Map([
    [REVERSED, 'the direction back from billing, the files agree'],
    [STRAIGHT, 'the direction forward from orders, the files agree'],
    [HALF, 'the direction back from orders, half-saved, the files disagree'],
  ]);
  const rows = ends.flatMap(([save, point, when, pair]) =>
    WAYS.map((way) => {
      const title = `the save ${save}, answered while it is ${when}: ${PAIR_LABELS.get(pair)}, ${way}`;

      return [title, { point, when, pair, way }] as const;
    }),
  );

  it.each(rows)('%s', async (_title, { point, when, pair, way }) => {
    const world = await createWorld({ hasOtherSchema: true });
    const disk = askedOver(world, way);
    const held = disk.hold('C');

    save(world);
    await held.reached;

    if (point !== null) {
      disk.failing.add(point);
    }

    if (when === 'held') {
      world.session.answerLeave('discard');
      await calm();
      expect(timesDone(world, way)).toBe(0);
      // While the answer waits the question is closed and the sheet is not available
      expect(leaveQuestionOf(world)).toBeNull();
      expect(snapshot(world).isBusy).toBe(true);
      expect(status(world)).toBe('saving');
      held.release();
    } else {
      held.release();
      await untilReal(() => expect(status(world)).toBe('error'));
      world.session.answerLeave('discard');
    }

    if (pair.agree) {
      await untilReal(() => expect(timesDone(world, way)).toBe(1));
    } else {
      await untilReal(() => expect(leaveQuestionOf(world)?.hasHalfSavedLink).toBe(true));
      await calm();
      expect(timesDone(world, way)).toBe(0);
      expect(snapshot(world).isBusy).toBe(false);
      expectHalfQuestion(world, point);
    }

    expect(await direction(world)).toEqual(pair);
  });
});

describe('project.json is never written: there is still a way out', () => {
  it('"Cancel", the reversal undone, "Save": "Don\'t save" is back and the pair is straight', async () => {
    const world = await createWorld();
    const disk = diskOf(world);

    disk.failing.add('C-stamp').add('S-stamp');
    reverse(world);
    save(world);
    await untilReal(() => expect(status(world)).toBe('error'));
    world.session.leave();
    expectHalfQuestion(world, null);

    for (let i = 0; i < 3; i += 1) {
      world.session.answerLeave('save');
      expect(leaveQuestionOf(world)).toBeNull();
      await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
      expectHalfQuestion(world, 'C-stamp');
    }

    world.session.answerLeave('cancel');
    openState(world).undo();
    save(world);
    await untilReal(() => expect(status(world)).not.toBe('saving'));
    world.session.leave();
    await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
    expect(leaveQuestionOf(world)!.hasHalfSavedLink).toBeUndefined();
    world.session.answerLeave('discard');
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(world)).toEqual(STRAIGHT);
  });
});

describe('"Cancel" and "Save" while a save runs under the question', () => {
  const rows = WAYS.flatMap((way) =>
    (['cancel', 'save'] as const).map((answer) => [way, answer] as const),
  );

  it.each(rows)('%s, the answer: %s', async (way, answer) => {
    const world = await createWorld({ hasOtherSchema: true });
    const disk = askedOver(world, way);
    const held = disk.hold('C');

    save(world);
    await held.reached;
    world.session.answerLeave(answer);
    expect(leaveQuestionOf(world)).toBeNull();
    await calm();
    expect(timesDone(world, way)).toBe(0);
    expect(snapshot(world).isBusy).toBe(answer === 'save');
    held.release();

    if (answer === 'cancel') {
      await untilReal(() => expect(status(world)).toBe('saved'));
      expect(world.open().schemaId).toBe(world.id);
      expect(timesDone(world, way)).toBe(0);
      renameNode(world, 'Accepted');
      expect(nameInEditor(world)).toBe('Accepted');
    } else {
      await untilReal(() => expect(timesDone(world, way)).toBe(1));
    }

    await calm();
    expect({
      question: leaveQuestionOf(world),
      direction: await direction(world),
      contractsWrites: disk.written.filter((path) => path === 'C').length,
      schemaWrites: disk.written.filter((path) => path === 'S').length,
    }).toEqual({
      question: null,
      direction: REVERSED,
      contractsWrites: 1,
      schemaWrites: 1,
    });
  });
});

describe('no save under way: the question opens in the same call and touches no file', () => {
  const failedAt = (point: Point) => async (world: World) => {
    const disk = diskOf(world);

    disk.failing.add(point);
    reverse(world);
    await world.open().persistence.save();
    disk.failing.clear();
  };

  const states: [string, (world: World) => void | Promise<void>, boolean][] = [
    ['a node renamed, nothing written', (world) => renameNode(world, 'Renamed'), true],
    ['reversed, nothing written', (world) => reverse(world), true],
    ['reversed, the last save failed at C', failedAt('C'), true],
    ['reversed, the last save failed at S', failedAt('S'), false],
  ];
  const rows = states.flatMap(([state, prepare, isOffered]) =>
    WAYS.map((way) => {
      // `[Function anonymous]` is how `%o` named the preparation, so the names of the tests stay
      const title = `${state} ([Function anonymous], "Don't save": ${isOffered}): ${way}`;

      return [title, { prepare, isOffered, way }] as const;
    }),
  );

  it.each(rows)('%s', async (_title, { prepare, isOffered, way }) => {
    const ops: string[] = [];
    const world = await createWorld({
      hasOtherSchema: true,
      wrap: (switched) =>
        new Proxy(switched, {
          get: (target, key) => {
            const member = Reflect.get(target, key) as unknown;

            if (typeof member !== 'function' || key === 'join') {
              return member;
            }

            return (...args: unknown[]) => {
              ops.push(`${String(key)} ${String(args[0])}`);

              return (member as (...args: unknown[]) => unknown).apply(target, args);
            };
          },
        }),
    });

    // The control: the log sees what the session does
    expect(ops.length).toBeGreaterThan(0);
    await prepare(world);
    ops.length = 0;
    go(world, way);
    // No wait of any kind before this line
    const question: Record<string, unknown> = { name: 'Orders', error: null };

    if (!isOffered) {
      question.hasHalfSavedLink = true;
    }

    expect(leaveQuestionOf(world)).toEqual(question);
    expect(snapshot(world).isBusy).toBe(false);
    await calm();
    expect(ops).toEqual([]);
    expect(timesDone(world, way)).toBe(0);
  });
});

describe('the open question changes by itself when the save under it ends', () => {
  it.each(WAYS)('%s', async (way) => {
    const world = await createWorld({ hasOtherSchema: true });
    const questions = countQuestions(world);
    const disk = askedOver(world, way);

    disk.failing.add('S');
    save(world);
    await untilReal(() => expect(leaveQuestionOf(world)?.hasHalfSavedLink).toBe(true));
    expectHalfQuestion(world, 'S');
    disk.failing.clear();
    save(world);
    await untilReal(() => expect(leaveQuestionOf(world)?.hasHalfSavedLink).toBeUndefined());
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
    expect(questions.asked).toBe(1);
    expect(timesDone(world, way)).toBe(0);
  });

  it('the window', async () => {
    const world = await createWorld();
    const disk = diskOf(world);

    reverse(world);
    const closing = closeWindow(world);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    disk.failing.add('S');
    save(world);
    await untilReal(() => expect(closing.guard.getState().hasHalfSavedLink).toBe(true));
    expect(closing.guard.getState()).toMatchObject({ open: true, isBusy: false });
    expect(reasonPath(closing.guard.getState().error)).toBe(world.schemaAbsolutePath);
    disk.failing.clear();
    save(world);
    await untilReal(() => expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined());
    expect(closing.guard.getState()).toEqual({ open: true, isBusy: false, error: null });
    expect(closing.decided()).toBe(false);
  });
});

describe('a save under the question that goes through whole', () => {
  const rows = (['save', 'discard', 'cancel'] as const).flatMap((answer) =>
    WAYS.map((way) => [answer, way] as const),
  );

  it.each(rows)(
    'the question stays, with three buttons and no reason; %s, %s',
    async (answer, way) => {
      const world = await createWorld({ hasOtherSchema: true });
      const disk = askedOver(world, way);

      save(world);
      await untilReal(() => expect(status(world)).toBe('saved'));
      await calm();
      expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
      expect(timesDone(world, way)).toBe(0);
      world.session.answerLeave(answer);

      if (answer === 'cancel') {
        await calm();
      } else {
        await untilReal(() => expect(timesDone(world, way)).toBe(1));
      }

      expect(timesDone(world, way)).toBe(answer === 'cancel' ? 0 : 1);
      expect(leaveQuestionOf(world)).toBeNull();
      expect(disk.written.filter((path) => path === 'C' || path === 'S')).toEqual(['C', 'S']);
      expect(await direction(world)).toEqual(REVERSED);
    },
  );

  it.each(['save', 'discard', 'cancel'] as const)('the window; %s', async (answer) => {
    const world = await createWorld();
    const disk = diskOf(world);

    reverse(world);
    const closing = closeWindow(world);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    save(world);
    await untilReal(() => expect(status(world)).toBe('saved'));
    await calm();
    expect(closing.guard.getState()).toEqual({ open: true, isBusy: false, error: null });
    closing.guard.answer(answer);
    await closing.done;
    expect(closing.closed()).toBe(answer !== 'cancel');
    expect(disk.written.filter((path) => path === 'C' || path === 'S')).toEqual(['C', 'S']);
    expect(await direction(world)).toEqual(REVERSED);
  });
});

describe('the answer comes at the very end of the save', () => {
  // The held write fails without touching the disk, so its end is only microtasks away: each step of it gets
  // the answer once.
  const steps = Array.from({ length: 40 }, (_, i) => i);

  it('"Don\'t save" at any microtask after a failure at the schema write: no way out over half, and the question says so', async () => {
    let early = 0;

    for (const step of steps) {
      const world = await createWorld();
      const disk = askedOver(world, 'leave');
      const held = disk.hold('S');

      save(world);
      await held.reached;
      disk.failing.add('S');
      held.release();

      for (let i = 0; i < step; i += 1) {
        await Promise.resolve();
      }

      if (leaveQuestionOf(world)?.hasHalfSavedLink !== true) {
        early += 1;
      }

      world.session.answerLeave('discard');
      await calm();
      expect(world.onLeave, `step ${step}`).not.toHaveBeenCalled();
      expectHalfQuestion(world, 'S');
      expect(snapshot(world).isBusy).toBe(false);
    }

    // The control: some of the answers came before the question had changed, and some after
    expect(early).toBeGreaterThan(0);
    expect(early).toBeLessThan(steps.length);
  }, 60_000);

  it('the same for the window', async () => {
    let early = 0;

    for (const step of steps) {
      const world = await createWorld();
      const disk = diskOf(world);

      reverse(world);
      const closing = closeWindow(world);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      const held = disk.hold('S');

      save(world);
      await held.reached;
      disk.failing.add('S');
      held.release();

      for (let i = 0; i < step; i += 1) {
        await Promise.resolve();
      }

      if (closing.guard.getState().hasHalfSavedLink !== true) {
        early += 1;
      }

      closing.guard.answer('discard');
      await calm();
      expect(closing.decided(), `step ${step}`).toBe(false);
      expect(closing.guard.getState()).toMatchObject({
        open: true,
        isBusy: false,
        hasHalfSavedLink: true,
      });
      expect(reasonPath(closing.guard.getState().error)).toBe(world.schemaAbsolutePath);
    }

    expect(early).toBeGreaterThan(0);
    expect(early).toBeLessThan(steps.length);
  }, 60_000);
});
