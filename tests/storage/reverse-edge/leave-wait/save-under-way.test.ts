// A way out waits for the save under way: when it goes through, fails, does not end or is asked for again.
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { advanceTime } from '@/storage/testing/tasks';
import {
  bytes,
  calm,
  closeWindow,
  countQuestions,
  direction,
  go,
  leaveQuestionOf,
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
  CLOSE_WAIT_LIMIT_MS,
  STRAIGHT,
  REVERSED,
  snapshot,
  status,
  renameNode,
  nameInEditor,
  nameOnDisk,
  reasonPath,
  fileOf,
  fakeClock,
  heldSave,
} from './way-out';

const NEW_TITLE = 'Edited title';

function editContract(world: World, value = NEW_TITLE) {
  expect(
    openState(world).dispatch({
      type: 'setContractValue',
      edgeId: 'in',
      contractId: 'b',
      path: ['title'],
      value,
    } as never),
  ).toMatchObject({ ok: true });
}

afterEach(() => vi.useRealTimers());

interface HeldCase {
  point: Point;
  meanwhile: (world: World) => void;
  way: Way;
  pair: typeof STRAIGHT;
  marks: Partial<Record<'title' | 'name', string>>;
}

describe('a way out waits for the whole save under way and asks nothing', () => {
  const nothing = () => {};
  const undoAndRename = (world: World) => {
    openState(world).undo();
    renameNode(world, 'Renamed');
  };

  it.each<[string, HeldCase]>([
    [
      `held at ${POINT_NAMES.C}, meanwhile a contract edited`,
      {
        point: 'C',
        meanwhile: editContract,
        way: 'leave',
        pair: REVERSED,
        marks: { title: NEW_TITLE },
      },
    ],
    [
      `held at ${POINT_NAMES.C}, meanwhile undone, a node renamed`,
      {
        point: 'C',
        meanwhile: undoAndRename,
        way: 'leave',
        pair: STRAIGHT,
        marks: { name: 'Renamed' },
      },
    ],
    [
      `held at ${POINT_NAMES['C-stamp']}, meanwhile a contract edited`,
      {
        point: 'C-stamp',
        meanwhile: editContract,
        way: 'select',
        pair: REVERSED,
        marks: { title: NEW_TITLE },
      },
    ],
    [
      `held at ${POINT_NAMES.S}, meanwhile undone`,
      {
        point: 'S',
        meanwhile: (world) => openState(world).undo(),
        way: 'create',
        pair: STRAIGHT,
        marks: {},
      },
    ],
    [
      `held at ${POINT_NAMES['S-stamp']}, meanwhile nothing`,
      { point: 'S-stamp', meanwhile: nothing, way: 'leave', pair: REVERSED, marks: {} },
    ],
  ])('%s', async (_title, { point, meanwhile, way, pair, marks }) => {
    const world = await createWorld({ hasOtherSchema: true });
    const questions = countQuestions(world);
    const { held } = await heldSave(world, point);

    meanwhile(world);
    go(world, way);
    await calm();
    expect(leaveQuestionOf(world)).toBeNull();
    expect(timesDone(world, way)).toBe(0);
    expect(snapshot(world).isBusy).toBe(true);
    held.release();
    await untilReal(() => expect(timesDone(world, way)).toBe(1));
    await calm();
    expect(timesDone(world, way)).toBe(1);
    expect(questions.asked).toBe(0);
    expect(await direction(world)).toEqual(pair);

    if (marks.title !== undefined) {
      expect((await bytes(world)).contracts).toContain(marks.title);
    }

    if (marks.name !== undefined) {
      expect(await nameOnDisk(world)).toBe(marks.name);
    }
  });
});

describe('the awaited save fails: one question with its reason', () => {
  const rows = (['C', 'C-stamp', 'S'] as const).flatMap((point) =>
    WAYS.map((way) => [POINT_NAMES[point], way, point] as const),
  );

  it.each(rows)('it fails at %s, the way out: %s', async (_name, way, point) => {
    const world = await createWorld({ hasOtherSchema: true });
    const questions = countQuestions(world);
    const { disk, held } = await heldSave(world, 'C');

    go(world, way);
    await calm();
    expect(questions.asked).toBe(0);
    disk.failing.add(point);
    held.release();
    await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
    await calm();
    expect({
      waysOutDone: timesDone(world, way),
      questionsAsked: questions.asked,
    }).toEqual({
      waysOutDone: 0,
      questionsAsked: 1,
    });
    expect(reasonPath(leaveQuestionOf(world)!.error)).toBe(fileOf(world, point));
    // The button "Don't save" is there exactly while the two files agree
    expect(leaveQuestionOf(world)!.hasHalfSavedLink === true).toBe(point !== 'C');
    expect((await direction(world)).agree).toBe(point === 'C');
    world.session.answerLeave('cancel');
    await calm();
    expect({
      question: leaveQuestionOf(world),
      isBusy: snapshot(world).isBusy,
      waysOutDone: timesDone(world, way),
      edgeFrom: openState(world).schema.edges.find((edge) => edge.id === 'in')!.from.node,
    }).toEqual({
      question: null,
      isBusy: false,
      waysOutDone: 0,
      edgeFrom: 'billing',
    });
    renameNode(world, 'After cancel');
    expect(nameInEditor(world)).toBe('After cancel');
  });
});

type Questions = ReturnType<typeof countQuestions>;

function expectStillWaiting(world: World, questions: Questions) {
  expect(questions.asked).toBe(0);
  expect(world.onLeave).not.toHaveBeenCalled();
  expect(snapshot(world).isBusy).toBe(true);
  expect(status(world)).toBe('saving');
  expect(openState(world).schema.edges.find((edge) => edge.id === 'in')!.from.node).toBe('billing');
}

describe('a save that does not end', () => {
  it.each((['C', 'S'] as const).map((point) => [POINT_NAMES[point], point] as const))(
    'held at %s: no question for 60 s, and the window asks at 5 s',
    async (_name, point) => {
      const world = await createWorld();

      fakeClock();
      const questions = countQuestions(world);
      const { held } = await heldSave(world, point);

      world.session.leave();
      await advanceTime(60_000);
      await calm();
      expectStillWaiting(world, questions);

      const closing = closeWindow(world);

      await advanceTime(CLOSE_WAIT_LIMIT_MS - 1);
      expect(closing.kinds).toEqual([]);
      await advanceTime(1);
      expect(closing.kinds).toEqual(['slow']);
      closing.guard.answer('wait');
      await advanceTime(0);
      expect(closing.decided()).toBe(false);
      held.release();
      await untilReal(() => expect(closing.decided()).toBe(true));
      expect(closing.closed()).toBe(true);
      expect(closing.kinds).toEqual(['slow']);
      expect(questions.asked).toBe(0);
      expect(await direction(world)).toEqual(REVERSED);
    },
  );
});

function watchWayOuts(world: World) {
  const fileNamed = (id: string | null) =>
    snapshot(world).project.manifest.schemas.find((entry) => entry.id === id)!.file;
  const files = { other: fileNamed(world.otherId), third: fileNamed(world.thirdId) };
  const reads: string[] = [];

  world.adapter.beforeRead = async (path) => {
    reads.push(path);
  };

  const timesRead = (which: 'other' | 'third') =>
    reads.filter((read) => read.endsWith(files[which])).length;
  const newOnes = () =>
    snapshot(world).project.manifest.schemas.filter((entry) => entry.name === 'New one').length;
  /** How many new schemas the project had at each way out to the projects. */
  const newAtLeave: number[] = [];

  world.onLeave.mockImplementation(() => {
    newAtLeave.push(newOnes());
  });

  return { timesRead, newAtLeave };
}

interface Outcome {
  pair: string;
  opened: 'third' | 'other' | null;
  timesRead: (which: 'other' | 'third') => number;
  newAtLeave: number[];
}

function expectOutcome(world: World, { pair, opened, timesRead, newAtLeave }: Outcome) {
  if (opened === null) {
    expect(world.onLeave).toHaveBeenCalledTimes(1);
    // What was confirmed before the way out is done before it, and once
    expect(newAtLeave).toEqual([pair === 'create + leave' ? 1 : 0]);
  } else {
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(world.open().schemaId).toBe(opened === 'third' ? world.thirdId : world.otherId);
    expect(timesRead(opened)).toBe(1);
  }
}

// The latest choice of the user counts: the older rule, where the first way out counted and the next one did nothing,
// is taken back.
describe('a second way out while the first one waits: the latest one counts', () => {
  it.each([
    { pair: 'select + select', opened: 'third' },
    { pair: 'leave + select', opened: 'other' },
    { pair: 'select + leave', opened: null },
    { pair: 'create + leave', opened: null },
  ] as const)('$pair', async ({ pair, opened }) => {
    const world = await createWorld({ hasOtherSchema: true, hasThirdSchema: true });
    const questions = countQuestions(world);
    const { held } = await heldSave(world, 'C');
    const { timesRead, newAtLeave } = watchWayOuts(world);

    const [first, second] = pair.split(' + ') as [Way, Way];

    go(world, first);

    if (pair === 'select + select') {
      world.session.select(world.thirdId!);
    } else {
      go(world, second);
    }

    await calm();
    // Both wait for the save under way
    expect(world.open().schemaId).toBe(world.id);
    expect(world.onLeave).not.toHaveBeenCalled();
    held.release();

    if (opened === null) {
      await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    } else {
      const id = opened === 'third' ? world.thirdId : world.otherId;

      await untilReal(() => expect(world.open().schemaId).toBe(id));
    }

    await calm();

    expectOutcome(world, { pair, opened, timesRead, newAtLeave });

    // The schema chosen first may open for a moment and is not read again; one nobody chose is not read
    expect(timesRead('other')).toBeLessThanOrEqual(pair === 'create + leave' ? 0 : 1);

    if (opened !== 'third') {
      expect(timesRead('third')).toBe(0);
    }

    const manifest = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
      schemas: { name: string }[];
    };

    expect(manifest.schemas.filter((schema) => schema.name === 'New one')).toHaveLength(
      pair === 'create + leave' ? 1 : 0,
    );
    expect(snapshot(world).notice).toBeNull();
    expect(questions.asked).toBe(0);
    expect(await direction(world)).toEqual(REVERSED);
  });
});
