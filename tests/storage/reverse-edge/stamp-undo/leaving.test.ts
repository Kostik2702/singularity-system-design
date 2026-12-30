// Leaving the schema and closing the window after the last stamp failed: what is asked and what stays on disk.
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectOpError } from '@/features/app-context/project-error-text';
import { advanceTime } from '@/storage/testing/tasks';
import {
  bytes,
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
  POINT_NAMES,
  type Point,
  type Way,
  type World,
} from '@tests/storage/reverse-edge/support';
import { openState } from '@tests/storage/reverse-edge/open-state';
import {
  AUTOSAVE_DELAY_MS,
  STRAIGHT,
  REVERSED,
  HALF,
  status,
  unsaved,
  save,
  nameOnDisk,
  renameNode,
  fakeClock,
  failedAtLastStamp,
} from './reversal-steps';

function fileOf(world: World, error: Error | null | undefined) {
  return error instanceof ProjectOpError ? path.relative(world.dir, error.projectError.path) : null;
}

afterEach(() => vi.useRealTimers());

/** Fails the next write at `point`, once: a creation that follows writes `project.json` too. */
function failOnce(world: World, disk: ReturnType<typeof diskOf>, point: Point) {
  disk.failing.add(point);
  const { failWrite } = world.adapter;

  world.adapter.failWrite = (filePath) => {
    if (!failWrite!(filePath)) {
      return false;
    }

    disk.failing.clear();

    return true;
  };
}

interface DiscardCase {
  what: string;
  way: Way | 'window';
  edit: (world: World) => void;
  then: (world: World) => void;
}

async function expectAskedOnLeave(world: World) {
  world.session.leave();
  await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
  // The quiet save wrote the straight pair and failed at the last stamp again
  expect(leaveQuestionOf(world)!.hasHalfSavedLink).toBeUndefined();
  expect(fileOf(world, leaveQuestionOf(world)!.error)).toBe('project.json');
}

async function expectAskedOnClose(world: World) {
  const closing = closeWindow(world);

  await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
  expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined();

  return closing;
}

describe('"Don\'t save" with both files written and the last stamp not', () => {
  const undo = (world: World) => openState(world).undo();

  it.each<[string, DiscardCase]>([
    ['reversed, undone, leave', { what: 'reversed', way: 'leave', edit: reverse, then: undo }],
    ['reversed, undone, select', { what: 'reversed', way: 'select', edit: reverse, then: undo }],
    [
      'reversed, left as it is, create',
      { what: 'reversed', way: 'create', edit: reverse, then: () => {} },
    ],
    ['reversed, undone, window', { what: 'reversed', way: 'window', edit: reverse, then: undo }],
    [
      'a node renamed, undone, leave',
      { what: 'a node renamed', way: 'leave', edit: (world) => renameNode(world), then: undo },
    ],
  ])('%s', async (_title, { what, way, edit, then }) => {
    const { world, disk } = await failedAtLastStamp(edit);

    then(world);
    const before = await bytes(world);

    if (way === 'window') {
      const closing = closeWindow(world);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState().hasHalfSavedLink).toBeUndefined();
      closing.guard.answer('discard');
      await closing.done;
      expect(closing.closed()).toBe(true);
    } else {
      go(world, way);
      expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
      world.session.answerLeave('discard');
      await untilReal(() => expect(timesDone(world, way)).toBe(1));
    }

    await calm();
    expect(await bytes(world)).toEqual(before);

    if (what === 'reversed') {
      expect(await direction(world)).toEqual(REVERSED);
    } else {
      expect(await nameOnDisk(world)).toBe('Renamed');
    }

    // The files of the schema that was left; a creation writes the file of the new one and project.json
    expect(disk.written.filter((point) => point === 'S' || point === 'C')).toEqual([]);

    if (way !== 'create') {
      expect(disk.written).toEqual([]);
    }
  });

  it.each(['leave', 'window'] as const)(
    'autosave on, the disk still fails, %s: nothing is written after the answer',
    async (way) => {
      const world = await createWorld({ autosave: true });

      fakeClock();
      const disk = diskOf(world);

      disk.failing.add('S-stamp');
      reverse(world);
      await advanceTime(AUTOSAVE_DELAY_MS);
      await untilReal(() => expect(status(world)).toBe('error'));
      openState(world).undo();
      let closing: ReturnType<typeof closeWindow> | null = null;

      if (way === 'leave') {
        await expectAskedOnLeave(world);
      } else {
        closing = await expectAskedOnClose(world);
      }

      await calm();
      expect(await direction(world)).toEqual(STRAIGHT);
      const before = [...world.adapter.writes];

      if (closing === null) {
        world.session.answerLeave('discard');
        await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
      } else {
        closing.guard.answer('discard');
        await untilReal(() => expect(closing.closed()).toBe(true));
      }

      disk.failing.clear();
      await advanceTime(AUTOSAVE_DELAY_MS * 5);
      await calm();
      expect(world.adapter.writes).toEqual(before);
      expect(await direction(world)).toEqual(STRAIGHT);
    },
  );
});

async function expectEditableAfterCancel(world: World, way: Way) {
  world.session.answerLeave('cancel');
  await calm();
  expect({
    question: leaveQuestionOf(world),
    isBusy: world.session.getSnapshot().isBusy,
    waysOutDone: timesDone(world, way),
    edgeFrom: openState(world).schema.edges.find((edge) => edge.id === 'in')!.from.node,
  }).toEqual({
    question: null,
    isBusy: false,
    waysOutDone: 0,
    edgeFrom: 'billing',
  });
  renameNode(world, 'After cancel');
  expect(openState(world).schema.nodes.find((node) => node.id === 'orders')!.name).toBe(
    'After cancel',
  );
}

describe('the awaited save fails at the last stamp', () => {
  it.each(WAYS)('one question with its reason and with "Don\'t save": %s', async (way) => {
    const world = await createWorld({ hasOtherSchema: true });
    const questions = countQuestions(world);
    const disk = diskOf(world);
    const held = disk.hold('C');

    reverse(world);
    void save(world);
    await held.reached;
    go(world, way);
    await calm();
    expect(questions.asked).toBe(0);
    disk.failing.add('S-stamp');
    held.release();
    await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
    await calm();
    expect({
      waysOutDone: timesDone(world, way),
      questionsAsked: questions.asked,
      failedFile: fileOf(world, leaveQuestionOf(world)!.error),
      hasHalfSavedLink: leaveQuestionOf(world)!.hasHalfSavedLink,
      direction: await direction(world),
    }).toEqual({
      waysOutDone: 0,
      questionsAsked: 1,
      failedFile: 'project.json',
      hasHalfSavedLink: undefined,
      direction: REVERSED,
    });

    await expectEditableAfterCancel(world, way);
  });
});

describe('"Don\'t save" while the save made under the question is held, and it fails at the last stamp', () => {
  it.each(WAYS)('the way out is taken after it: %s', async (way) => {
    const world = await createWorld({ hasOtherSchema: true });
    const disk = diskOf(world);

    reverse(world);
    go(world, way);
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
    const held = disk.hold('C');

    void save(world);
    await held.reached;
    failOnce(world, disk, 'S-stamp');
    world.session.answerLeave('discard');
    await calm();
    expect(timesDone(world, way)).toBe(0);
    held.release();
    await untilReal(() => expect(timesDone(world, way)).toBe(1));
    await calm();
    expect(world.adapter.writes.filter((write) => write.startsWith('FAIL'))).toEqual([
      `FAIL ${world.manifestAbsolutePath}`,
    ]);
    expect(await direction(world)).toEqual(REVERSED);
    // Written once each: nothing of the schema that was left goes to the disk after the failure
    expect(disk.written.filter((point) => point === 'S' || point === 'C')).toEqual(['C', 'S']);
  });
});

describe('project.json is never written again', () => {
  it('the reversal put back and "Save" make "Don\'t save" possible', async () => {
    const { world } = await failedAtLastStamp();

    openState(world).undo();
    world.adapter.beforeWrite = null;
    world.adapter.afterWrite = null;
    world.adapter.failWrite = (filePath) => filePath === world.manifestAbsolutePath;
    await save(world);
    expect(await direction(world)).toEqual(HALF);
    world.session.leave();
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });

    for (let i = 0; i < 3; i += 1) {
      world.session.answerLeave('save');
      expect(leaveQuestionOf(world)).toBeNull();
      await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
      expect(leaveQuestionOf(world)!.hasHalfSavedLink).toBe(true);
      expect(fileOf(world, leaveQuestionOf(world)!.error)).toBe('project.json');
      expect(world.onLeave).not.toHaveBeenCalled();
    }

    world.session.answerLeave('cancel');
    await calm();
    openState(world).redo();
    await save(world);
    world.session.leave();
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
    world.session.answerLeave('discard');
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(world)).toEqual(REVERSED);
  });
});

interface AskedAgain {
  closing: ReturnType<typeof closeWindow>;
  point: Point;
  pair: typeof STRAIGHT;
}

async function expectAskedAgain(world: World, { closing, point, pair }: AskedAgain) {
  const asked = closing.guard.getState();

  expect(asked.isBusy).toBe(false);
  expect(asked.open).toBe(true);
  expect(fileOf(world, asked.error)).toBe(
    point === 'S' ? path.relative(world.dir, world.schemaAbsolutePath) : 'project.json',
  );
  expect(asked.hasHalfSavedLink === true).toBe(!pair.agree);
  expect(await direction(world)).toEqual(pair);
}

describe('the window closes after the last stamp failed and the reversal was undone', () => {
  it.each<[string, Point, typeof STRAIGHT]>([
    [POINT_NAMES.S, 'S', HALF],
    [POINT_NAMES['S-stamp'], 'S-stamp', STRAIGHT],
  ])(
    '"Save" fails at %s: asked again with the reason, then "Save" closes it',
    async (_name, point, pair) => {
      const { world, disk } = await failedAtLastStamp();

      openState(world).undo();
      const drafts: string[] = [];

      world.session.unsavedWork.setDraftFlusher((request) => drafts.push(request));
      disk.failing.add(point);
      const closing = closeWindow(world);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      expect(closing.guard.getState()).toEqual({ open: true, isBusy: false, error: null });
      // `isBusy` lasts one write: every change is taken from the subscription, a poll can come too late
      const busy: boolean[] = [];
      const unwatch = closing.guard.subscribe(() => {
        const isBusyNow = closing.guard.getState().isBusy;

        if (busy.at(-1) !== isBusyNow) {
          busy.push(isBusyNow);
        }
      });

      closing.guard.answer('save');
      await untilReal(() => expect(busy).toEqual([true, false]));
      unwatch();
      await expectAskedAgain(world, { closing, point, pair });
      expect(drafts).toContain('hold');
      expect(drafts).not.toContain('release');

      disk.failing.clear();
      closing.guard.answer('save');
      await closing.done;
      expect(closing.closed()).toBe(true);
      expect(drafts).not.toContain('release');
      expect(await direction(world)).toEqual(STRAIGHT);
      expect(status(world)).toBe('saved');
      // The window goes: no edit comes after its last write
      reverse(world);
      expect(openState(world).schema.edges.find((edge) => edge.id === 'in')!.from.node).toBe(
        'orders',
      );
    },
  );

  it('"Cancel" keeps the schema unsaved and lets the drafts go', async () => {
    const { world } = await failedAtLastStamp();

    openState(world).undo();
    const drafts: string[] = [];

    world.session.unsavedWork.setDraftFlusher((request) => drafts.push(request));
    const closing = closeWindow(world);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    closing.guard.answer('cancel');
    await closing.done;
    expect(closing.closed()).toBe(false);
    expect(drafts.at(-1)).toBe('release');
    expect(unsaved(world)).toBe(true);
    renameNode(world, 'Still open');
    expect(openState(world).schema.nodes.find((node) => node.id === 'orders')!.name).toBe(
      'Still open',
    );
  });
});
