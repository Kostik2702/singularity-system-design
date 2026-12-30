// Closing the window while a save is under way, also under an open question.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { advanceTime } from '@/storage/testing/tasks';
import {
  calm,
  closeWindow,
  direction,
  diskOf,
  go,
  leaveQuestionOf,
  reverse,
  timesDone,
  untilReal,
  WAYS,
  createWorld,
  POINT_NAMES,
  type Point,
  type World,
} from '@tests/storage/reverse-edge/support';
import {
  CLOSE_WAIT_LIMIT_MS,
  AUTOSAVE_DELAY_MS,
  STRAIGHT,
  REVERSED,
  HALF,
  snapshot,
  status,
  save,
  renameNode,
  nameInEditor,
  reasonPath,
  fileOf,
  fakeClock,
  heldSave,
} from './way-out';

afterEach(() => vi.useRealTimers());

interface ClosingCase {
  autosave: boolean;
  point: Point | null;
  when: 'held' | 'ended';
  pair: typeof STRAIGHT;
}

interface ClosingOutcome {
  closing: ReturnType<typeof closeWindow>;
  point: Point | null;
  pair: typeof STRAIGHT;
}

async function expectClosingOutcome(world: World, { closing, point, pair }: ClosingOutcome) {
  await calm();
  expect(closing.decided()).toBe(pair.agree);

  if (pair.agree) {
    expect(closing.closed()).toBe(true);
  } else {
    const shown = closing.guard.getState();

    expect(shown).toMatchObject({ open: true, isBusy: false, hasHalfSavedLink: true });
    expect(shown.kind).toBeUndefined();
    expect(reasonPath(shown.error)).toBe(fileOf(world, point!));
  }

  expect(await direction(world)).toEqual(pair);
  // After the end of this save nothing else is written
  const before = [...world.adapter.writes];

  await advanceTime(AUTOSAVE_DELAY_MS * 5);
  await calm();
  expect(world.adapter.writes).toEqual(before);
}

describe('the same when the window closes', () => {
  it.each<[string, ClosingCase]>([
    [
      'autosave off, the save goes through, answered while it is held',
      { autosave: false, point: null, when: 'held', pair: REVERSED },
    ],
    [
      `autosave off, the save fails at ${POINT_NAMES.S}, answered while it is held`,
      { autosave: false, point: 'S', when: 'held', pair: HALF },
    ],
    [
      `autosave off, the save fails at ${POINT_NAMES.S}, answered while it is ended`,
      { autosave: false, point: 'S', when: 'ended', pair: HALF },
    ],
    [
      `autosave on, the save fails at ${POINT_NAMES.C}, answered while it is held`,
      { autosave: true, point: 'C', when: 'held', pair: STRAIGHT },
    ],
    [
      `autosave on, the save fails at ${POINT_NAMES['C-stamp']}, answered while it is held`,
      { autosave: true, point: 'C-stamp', when: 'held', pair: HALF },
    ],
  ])('%s', async (_title, { autosave, point, when, pair }) => {
    const world = await createWorld({ autosave });

    fakeClock();
    const disk = diskOf(world);

    if (autosave) {
      disk.failing.add('C');
    }

    reverse(world);
    const closing = closeWindow(world);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined();
    disk.failing.clear();
    const held = disk.hold('C');

    save(world);
    await held.reached;

    if (point !== null) {
      disk.failing.add(point);
    }

    if (when === 'held') {
      closing.guard.answer('discard');
      await calm();
      expect(closing.decided()).toBe(false);
      // The question stays, its buttons are not available
      expect(closing.guard.getState()).toMatchObject({ open: true, isBusy: true });
      held.release();
      await untilReal(() => expect(closing.guard.getState().isBusy).toBe(false));
    } else {
      held.release();
      await untilReal(() => expect(status(world)).toBe('error'));
      closing.guard.answer('discard');
    }

    await expectClosingOutcome(world, { closing, point, pair });
  });
});

describe('a save begun under the question of the window that does not end', () => {
  it('5 s after "Don\'t save", not sooner, the window can be closed anyway', async () => {
    const world = await createWorld();

    fakeClock();
    const disk = diskOf(world);

    reverse(world);
    const closing = closeWindow(world);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    const held = disk.hold('C');

    save(world);
    await held.reached;
    await advanceTime(CLOSE_WAIT_LIMIT_MS * 2);
    closing.guard.answer('discard');
    await advanceTime(CLOSE_WAIT_LIMIT_MS - 1);
    expect(closing.kinds).toEqual(['unsaved']);
    expect(closing.guard.getState().isBusy).toBe(true);
    await advanceTime(1);
    expect(closing.kinds).toEqual(['unsaved', 'slow']);
    closing.guard.answer('discard');
    await advanceTime(0);
    expect(closing.closed()).toBe(true);
    held.release();
    await untilReal(() => expect(status(world)).not.toBe('saving'));
  });
});

async function expectWindowAsksInstead(world: World, closing: ReturnType<typeof closeWindow>) {
  await calm();
  expect(leaveQuestionOf(world)).toBeNull();
  expect(closing.guard.getState()).toMatchObject({ open: true, hasHalfSavedLink: true });
}

interface Answered {
  closing: ReturnType<typeof closeWindow>;
  answer: 'cancel' | 'save';
}

async function expectAnswered(world: World, { closing, answer }: Answered) {
  if (answer === 'cancel') {
    expect({
      isClosed: closing.closed(),
      isBusy: snapshot(world).isBusy,
    }).toEqual({
      isClosed: false,
      isBusy: false,
    });
    renameNode(world, 'Still editable');
    expect(nameInEditor(world)).toBe('Still editable');
  } else {
    expect({
      isClosed: closing.closed(),
      direction: await direction(world),
    }).toEqual({
      isClosed: true,
      direction: REVERSED,
    });
  }
}

describe('the window closes while a way out waits for a save that fails', () => {
  const rows = WAYS.flatMap((way) =>
    (['cancel', 'save'] as const).map((answer) => [way, answer] as const),
  );

  it.each(rows)('%s, the answer: %s', async (way, answer) => {
    const world = await createWorld({ hasOtherSchema: true });
    const { disk, held } = await heldSave(world, 'S');

    go(world, way);
    await calm();
    const closing = closeWindow(world);

    await calm();
    expect(closing.kinds).toEqual([]);
    disk.failing.add('S');
    held.release();
    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    await expectWindowAsksInstead(world, closing);
    disk.failing.clear();
    closing.guard.answer(answer);
    await closing.done;
    await calm();
    expect({
      question: leaveQuestionOf(world),
      waysOutDone: timesDone(world, way),
    }).toEqual({
      question: null,
      waysOutDone: 0,
    });

    await expectAnswered(world, { closing, answer });
  });
});
