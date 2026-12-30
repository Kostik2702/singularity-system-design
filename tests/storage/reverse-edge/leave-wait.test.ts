// Leaving a schema and closing the window wait for the save under way, and "Don't save" never leaves half of a reversal
// on disk. Production wiring over real files (./support.ts). Expectations come from the required behaviour, never from
// the code. See also tests/e2e/save/leave-wait.spec.ts and ./journal.test.ts.
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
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
  half,
  leaveQuestionOf,
  reverse,
  timesDone,
  untilReal,
  WAYS,
  createWorld,
  type Point,
  type Way,
  type World,
} from './support';
import { openState } from './open-state';

// Written literally from the requirement, not from the constants of the code.
const CLOSE_WAIT_LIMIT_MS = 5000;
const AUTOSAVE_DELAY_MS = 1000;

const STRAIGHT = { from: 'orders', dir: 'forward', agree: true };
const REVERSED = { from: 'billing', dir: 'backward', agree: true };
/** The contracts are reversed on disk and the edge is not. */
const HALF = { from: 'orders', dir: 'backward', agree: false };

function snapshot(world: World) {
  return world.session.getSnapshot();
}

function status(world: World) {
  return world.open().persistence.status;
}

/** The button "Save" and Ctrl+S. */
function save(world: World) {
  void world.open().persistence.save();
}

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

function renameNode(world: World, name: string) {
  expect(openState(world).dispatch({ type: 'updateNode', id: 'orders', patch: { name } })).toEqual({
    ok: true,
  });
}

function nameInEditor(world: World) {
  return openState(world).schema.nodes.find((node) => node.id === 'orders')?.name;
}

async function nameOnDisk(world: World) {
  return (JSON.parse(await fs.readFile(world.schemaAbsolutePath, 'utf8')) as SchemaFile).nodes.find(
    (node) => node.id === 'orders',
  )?.name;
}

function reasonPath(error: Error | null | undefined) {
  return error instanceof ProjectOpError ? error.projectError.path : null;
}

function fileOf(world: World, point: Point) {
  if (point === 'C') {
    return world.contractsAbsolutePath;
  }

  if (point === 'S') {
    return world.schemaAbsolutePath;
  }

  return world.manifestAbsolutePath;
}

/** Only the timers of the app are fake: the files are real and need the real clock. */
function fakeClock() {
  return vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

afterEach(() => vi.useRealTimers());

/** `e1` is reversed, "Save" is pressed and its write is held at `point`. */
async function heldSave(world: World, point: Point) {
  const disk = diskOf(world);
  const held = disk.hold(point);

  reverse(world);
  save(world);
  await held.reached;

  return { disk, held };
}

/** The question about leaving is open over a reversal nothing of which is written. */
function askedOver(world: World, way: Way) {
  const disk = diskOf(world);

  reverse(world);
  go(world, way);
  expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });

  return disk;
}

function expectHalfQuestion(world: World, point: Point | null) {
  expect(leaveQuestionOf(world)).toMatchObject({ name: 'Orders', hasHalfSavedLink: true });

  if (point === null) {
    expect(leaveQuestionOf(world)!.error).toBeNull();
  } else {
    expect(reasonPath(leaveQuestionOf(world)!.error)).toBe(fileOf(world, point));
  }
}

interface HeldCase {
  point: Point;
  meanwhile: (world: World) => void;
  way: Way;
  pair: typeof STRAIGHT;
  marks: Partial<Record<'title' | 'name', string>>;
}

describe('S-10: a way out waits for the whole save under way and asks nothing', () => {
  const nothing = () => {};
  const undoAndRename = (world: World) => {
    openState(world).undo();
    renameNode(world, 'Renamed');
  };

  it.each<[string, HeldCase]>([
    [
      'held at C, meanwhile a contract edited',
      {
        point: 'C',
        meanwhile: editContract,
        way: 'leave',
        pair: REVERSED,
        marks: { title: NEW_TITLE },
      },
    ],
    [
      'held at C, meanwhile undone, a node renamed',
      {
        point: 'C',
        meanwhile: undoAndRename,
        way: 'leave',
        pair: STRAIGHT,
        marks: { name: 'Renamed' },
      },
    ],
    [
      'held at C-stamp, meanwhile a contract edited',
      {
        point: 'C-stamp',
        meanwhile: editContract,
        way: 'select',
        pair: REVERSED,
        marks: { title: NEW_TITLE },
      },
    ],
    [
      'held at S, meanwhile undone',
      {
        point: 'S',
        meanwhile: (world) => openState(world).undo(),
        way: 'create',
        pair: STRAIGHT,
        marks: {},
      },
    ],
    [
      'held at S-stamp, meanwhile nothing',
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

describe('S-11: the awaited save fails: one question with its reason', () => {
  const rows = (['C', 'C-stamp', 'S'] as const).flatMap((point) =>
    WAYS.map((way) => [point, way] as const),
  );

  it.each(rows)('it fails at %s, the way out: %s', async (point, way) => {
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

describe('S-12: a save that does not end', () => {
  it.each(['C', 'S'] as const)(
    'held at %s: no question for 60 s, and the window asks at 5 s',
    async (point) => {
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

describe('S-15: "Don\'t save" after Ctrl+S under the open question', () => {
  const ends: [string, Point | null, 'held' | 'ended', typeof STRAIGHT][] = [
    ['goes through', null, 'held', REVERSED],
    ['fails at C', 'C', 'held', STRAIGHT],
    ['fails at C-stamp', 'C-stamp', 'held', HALF],
    ['fails at S', 'S', 'held', HALF],
    ['fails at S', 'S', 'ended', HALF],
  ];
  // The same text `%o` gave for each pair, so the names of the tests stay
  const PAIR_LABELS = new Map([
    [REVERSED, "{ from: 'billing', …(2) }"],
    [STRAIGHT, "{ from: 'orders', dir: 'forward', …(1) }"],
    [HALF, "{ from: 'orders', …(2) }"],
  ]);
  const rows = ends.flatMap(([save, point, when, pair]) =>
    WAYS.map((way) => {
      const title = `the save ${save} (${point}), answered while it is ${when}: ${PAIR_LABELS.get(pair)}, ${way}`;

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

describe('S-16: the same when the window closes', () => {
  it.each<[string, ClosingCase]>([
    [
      'autosave false, the save goes through (null), answered while it is held',
      { autosave: false, point: null, when: 'held', pair: REVERSED },
    ],
    [
      'autosave false, the save fails at S (S), answered while it is held',
      { autosave: false, point: 'S', when: 'held', pair: HALF },
    ],
    [
      'autosave false, the save fails at S (S), answered while it is ended',
      { autosave: false, point: 'S', when: 'ended', pair: HALF },
    ],
    [
      'autosave true, the save fails at C (C), answered while it is held',
      { autosave: true, point: 'C', when: 'held', pair: STRAIGHT },
    ],
    [
      'autosave true, the save fails at C-stamp (C-stamp), answered while it is held',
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

describe('S-17: a save begun under the question of the window that does not end', () => {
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

async function expectAutosaveOnNextEdit(world: World) {
  // The lead's decision: autosave waits for the next edit
  world.adapter.writes.length = 0;
  await advanceTime(AUTOSAVE_DELAY_MS * 5);
  await calm();
  expect(world.adapter.writes).toEqual([]);
  renameNode(world, 'The next edit');
  await advanceTime(AUTOSAVE_DELAY_MS - 1);
  await calm();
  expect(world.adapter.writes).toEqual([]);
  await advanceTime(1);
  await untilReal(() => expect(status(world)).toBe('saved'));
  expect(await direction(world)).toEqual(REVERSED);
  expect(await nameOnDisk(world)).toBe('The next edit');
}

describe('S-18: the changes given up are not written while the next schema opens', () => {
  /** Autosave on; the save failed at C, the question is open, one more edit came in under it. */
  async function givenUp(way: Way) {
    const world = await createWorld({ autosave: true, hasOtherSchema: true });

    fakeClock();
    const disk = diskOf(world);

    disk.failing.add('C');
    reverse(world);
    await advanceTime(AUTOSAVE_DELAY_MS);
    await untilReal(() => expect(status(world)).toBe('error'));
    go(world, way);
    await untilReal(() => expect(leaveQuestionOf(world)?.error).toBeInstanceOf(Error));
    renameNode(world, 'Under the question');
    disk.failing.clear();

    return { world, disk };
  }

  /** Holds the reading of the other schema and the writing of the new one; `fail` makes it fail. */
  function holdOther(world: World) {
    let release = () => {};
    let reach = () => {};
    const reached = new Promise<void>((resolve) => {
      reach = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const isOther = (path: string) =>
      path.includes('/schemas/') &&
      path !== world.schemaAbsolutePath &&
      path !== world.contractsAbsolutePath;
    const wait = async (path: string) => {
      if (!isOther(path)) {
        return;
      }

      reach();
      await gate;
    };

    const { beforeWrite, failWrite } = world.adapter;

    world.adapter.beforeRead = wait;

    world.adapter.beforeWrite = async (path) => {
      await beforeWrite?.(path);
      await wait(path);
    };

    return {
      reached,
      release,
      fail: () => {
        world.adapter.failRead = isOther;
        world.adapter.failWrite = (path) => isOther(path) || failWrite?.(path) === true;
        release();
      },
    };
  }

  it('the other schema opens: the old files hold the straight pair', async () => {
    const { world } = await givenUp('select');
    const other = holdOther(world);
    const before = await bytes(world);

    world.adapter.writes.length = 0;
    world.session.answerLeave('discard');
    await other.reached;
    await advanceTime(3000);
    save(world); // Ctrl+S works under any window (shortcuts.ts)
    await calm();
    expect(world.adapter.writes).toEqual([]);
    other.release();
    await untilReal(() => expect(timesDone(world, 'select')).toBe(1));
    await advanceTime(3000);
    await calm();
    expect(world.adapter.writes).toEqual([]);
    expect(await bytes(world)).toEqual(before);
    expect(await direction(world)).toEqual(STRAIGHT);
  });

  it('the screen goes away meanwhile (a render failure): its last save writes nothing either', async () => {
    const { world } = await givenUp('select');
    const other = holdOther(world);

    world.adapter.writes.length = 0;
    world.session.answerLeave('discard');
    await other.reached;
    world.session.dispose();
    await advanceTime(3000);
    await calm();
    expect(world.adapter.writes).toEqual([]);
    other.release();
    await calm();
    expect(world.adapter.writes).toEqual([]);
    expect(await direction(world)).toEqual(STRAIGHT);
  });

  it.each(['select', 'create'] as const)(
    '%s fails: the old schema stays unsaved and is saved as usual',
    async (way) => {
      const { world } = await givenUp(way);
      const other = holdOther(world);

      world.adapter.writes.length = 0;
      world.session.answerLeave('discard');
      await other.reached;
      await advanceTime(3000);
      await calm();
      expect(world.adapter.writes).toEqual([]);
      other.fail();
      await untilReal(() => expect(snapshot(world).notice).not.toBeNull());
      await untilReal(() => expect(snapshot(world).isBusy).toBe(false));
      expect(world.open().schemaId).toBe(world.id);
      expect(nameInEditor(world)).toBe('Under the question');
      expect(world.session.unsavedWork.hasUnsavedChanges()).toBe(true);
      await expectAutosaveOnNextEdit(world);
    },
  );
});

describe('S-19: autosave is switched while the save runs', () => {
  async function switchedOff() {
    const world = await createWorld({ autosave: true });

    fakeClock();
    const disk = diskOf(world);
    const questions = countQuestions(world);
    const held = disk.hold('C');

    reverse(world);
    await advanceTime(AUTOSAVE_DELAY_MS);
    await held.reached;
    world.settings.autosave = false;
    openState(world).undo();
    world.session.leave();
    await calm();
    expect(questions.asked).toBe(0);

    return { world, disk, held, questions };
  }

  it('off: no write is added, the question has the note, no reason and no "Don\'t save"; "Save" makes the pair', async () => {
    const { world, disk, held, questions } = await switchedOff();

    held.release();
    await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
    await advanceTime(AUTOSAVE_DELAY_MS * 3);
    await calm();
    expect(disk.written).toEqual(['C', 'C-stamp']);
    expectHalfQuestion(world, null);
    expect(world.onLeave).not.toHaveBeenCalled();
    world.session.answerLeave('save');
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(questions.asked).toBe(1);
    expect(await direction(world)).toEqual(STRAIGHT);
  });

  it('on again while it waits: no question, the straight pair, the way out is done', async () => {
    const { world, held, questions } = await switchedOff();

    world.settings.autosave = true;
    held.release();
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(questions.asked).toBe(0);
    expect(await direction(world)).toEqual(STRAIGHT);
  });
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
describe('S-20: a second way out while the first one waits: the latest one counts', () => {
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

describe('S-21: project.json is never written: there is still a way out', () => {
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

describe('S-22: the window closes while a way out waits for a save that fails', () => {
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

describe('S-23: "Cancel" and "Save" while a save runs under the question', () => {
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

describe('S-24: no save under way: the question opens in the same call and touches no file', () => {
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

describe('S-26: the open question changes by itself when the save under it ends', () => {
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

describe('the writes held by "Don\'t save" start again wherever the schema stays open', () => {
  /** The schema that stayed is an ordinary one: "Save" writes it, and so does the timer after an edit. */
  async function savesAsUsual(world: World) {
    renameNode(world, 'By hand');
    save(world);
    await untilReal(() => expect(status(world)).toBe('saved'));
    expect(await nameOnDisk(world)).toBe('By hand');
    world.settings.autosave = true;
    renameNode(world, 'By the timer');
    await advanceTime(AUTOSAVE_DELAY_MS);
    await untilReal(() => expect(status(world)).toBe('saved'));
    expect(await nameOnDisk(world)).toBe('By the timer');
    expect((await direction(world)).agree).toBe(true);
  }

  it.each(WAYS)('%s: asked again because of half, twice, then "Cancel"', async (way) => {
    const world = await createWorld({ hasOtherSchema: true });

    fakeClock();
    const disk = askedOver(world, way);

    for (let i = 0; i < 2; i += 1) {
      const held = disk.hold('C');

      save(world);
      await held.reached;
      disk.failing.add('S');
      world.session.answerLeave('discard');
      held.release();
      await untilReal(() => expect(leaveQuestionOf(world)?.hasHalfSavedLink).toBe(true));
      world.session.answerLeave('cancel');
      disk.failing.clear();

      if (i === 0) {
        // Back to a question with three buttons
        save(world);
        await untilReal(() => expect(status(world)).toBe('saved'));
        reverse(world);
        go(world, way);
        expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
      }
    }

    expect(half(world)).toBe(true);
    await savesAsUsual(world);
  });

  it.each(['asked again, then "Cancel"', 'the close failed', 'closed anyway, the close failed'])(
    'the window: %s',
    async (how) => {
      const world = await createWorld();

      fakeClock();
      const disk = diskOf(world);

      reverse(world);
      const closing = closeWindow(world);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      const held = disk.hold('C');

      save(world);
      await held.reached;

      if (how.startsWith('asked')) {
        disk.failing.add('S');
      }

      closing.guard.answer('discard');

      if (how.startsWith('closed anyway')) {
        await advanceTime(CLOSE_WAIT_LIMIT_MS);
        closing.guard.answer('discard');
        await advanceTime(0);
        expect(closing.closed()).toBe(true);
        closing.guard.onCloseFailed();
        held.release();
      } else {
        held.release();

        if (how.startsWith('asked')) {
          await untilReal(() => expect(closing.guard.getState().hasHalfSavedLink).toBe(true));
          closing.guard.answer('cancel');
          await closing.done;
          expect(closing.closed()).toBe(false);
          disk.failing.clear();
        } else {
          await closing.done;
          expect(closing.closed()).toBe(true);
          expect(await direction(world)).toEqual(REVERSED);
          // The window that could not be closed: the platform tells the guard
          closing.guard.onCloseFailed();
        }
      }

      await untilReal(() => expect(status(world)).not.toBe('saving'));
      await savesAsUsual(world);
    },
  );

  it('the window: asked again, the answer "Save", the close failed: the hold is lifted once', async () => {
    const world = await createWorld();

    fakeClock();
    const disk = diskOf(world);

    reverse(world);
    const closing = closeWindow(world);

    await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
    const held = disk.hold('C');

    save(world);
    await held.reached;
    disk.failing.add('S');
    closing.guard.answer('discard');
    held.release();
    await untilReal(() => expect(closing.guard.getState().hasHalfSavedLink).toBe(true));
    disk.failing.clear();
    closing.guard.answer('save');
    await closing.done;
    expect(closing.closed()).toBe(true);
    closing.guard.onCloseFailed();
    await savesAsUsual(world);
  });
});

describe('Delete while a way out is under way', () => {
  const REMOVED = 'orders';
  const remove = (world: World) =>
    openState(world).dispatch({ type: 'removeNodes', ids: [REMOVED] });
  const has = (world: World) => openState(world).schema.nodes.some((node) => node.id === REMOVED);

  async function expectDeleteKeptOut(world: World) {
    world.session.leave();
    remove(world);
    expect(has(world)).toBe(true);
    world.session.select(world.otherId!);
    remove(world);
    expect(has(world)).toBe(true);
    const refused = world.session.create('Refused');

    remove(world);
    expect({
      hasNode: has(world),
      isCreated: (await refused).ok,
    }).toEqual({
      hasNode: true,
      isCreated: false,
    });
    await calm();
    remove(world);
    expect(has(world)).toBe(true);
    expect(world.open().schemaId).toBe(world.id);
  }

  it.each([
    ['a node', { type: 'removeNodes', ids: [REMOVED] }],
    ['an edge', { type: 'removeEdges', ids: ['in'] }],
    ['nodes and edges', { type: 'removeSelection', nodes: [REMOVED], edges: ['in'] }],
  ] as const)(
    'takes nothing during the wait, and works again after the refusal: %s',
    async (_what, command) => {
      const world = await createWorld({ hasOtherSchema: true });
      const { disk, held } = await heldSave(world, 'C');
      const ids = () => {
        const { nodes, edges } = openState(world).schema;

        return [...nodes, ...edges].map((element) => element.id);
      };

      const before = ids();

      world.session.leave();
      openState(world).dispatch(command);
      expect(ids()).toEqual(before);
      disk.failing.add('C');
      held.release();
      await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
      world.session.answerLeave('cancel');
      openState(world).dispatch(command);
      expect(ids().length).toBeLessThan(before.length);
    },
  );

  it('takes nothing while the answer "Don\'t save" waits', async () => {
    const world = await createWorld();
    const disk = askedOver(world, 'leave');
    const held = disk.hold('C');

    save(world);
    await held.reached;
    world.session.answerLeave('discard');
    remove(world);
    expect(has(world)).toBe(true);
    held.release();
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(has(world)).toBe(true);
  });

  it('neither a second way out nor a refused creation lets Delete in while the way out waits', async () => {
    const world = await createWorld({ hasOtherSchema: true });
    const questions = countQuestions(world);
    const { held } = await heldSave(world, 'C');

    await expectDeleteKeptOut(world);
    held.release();
    // The schema chosen after "to the projects" opens, so what became of the node is read in the file
    await untilReal(() => expect(timesDone(world, 'select')).toBe(1));
    await calm();
    expect(world.open().schemaId).toBe(world.otherId);
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(questions.asked).toBe(0);
    const onDisk = JSON.parse(await fs.readFile(world.schemaAbsolutePath, 'utf8')) as SchemaFile;

    expect(onDisk.nodes.map((node) => node.id)).toContain(REMOVED);
    expect(await direction(world)).toEqual(REVERSED);
    expect(await fs.readFile(world.manifestAbsolutePath, 'utf8')).not.toContain('Refused');
  });

  it('works on the schema that opened, and on the one that stayed when the other did not open', async () => {
    const world = await createWorld({ hasOtherSchema: true, hasThirdSchema: true });

    world.adapter.failRead = (path) =>
      path.includes('/schemas/') &&
      path !== world.schemaAbsolutePath &&
      path !== world.contractsAbsolutePath;
    world.session.select(world.otherId!);
    await untilReal(() => expect(snapshot(world).notice).not.toBeNull());
    await untilReal(() => expect(snapshot(world).isBusy).toBe(false));
    remove(world);
    expect(has(world)).toBe(false);
    save(world);
    await untilReal(() => expect(status(world)).toBe('saved'));
    world.adapter.failRead = null;
    world.session.select(world.otherId!);
    await untilReal(() => expect(timesDone(world, 'select')).toBe(1));
    await untilReal(() => expect(snapshot(world).isBusy).toBe(false));
    const added = { id: 'added', type: 'cache', name: 'added', position: { x: 0, y: 0 } } as const;

    openState(world).dispatch({ type: 'addNode', args: added });
    expect(openState(world).schema.nodes.map((node) => node.id)).toContain('added');
    openState(world).dispatch({ type: 'removeNodes', ids: ['added'] });
    expect(openState(world).schema.nodes.map((node) => node.id)).not.toContain('added');
  });
});

describe('the answer comes at the very end of the save', () => {
  // The held write fails without touching the disk, so its end is only microtasks away: each step of it gets
  // the answer once.
  const steps = Array.from({ length: 40 }, (_, i) => i);

  it('"Don\'t save" at any microtask after a failure at S: no way out over half, and the question says so', async () => {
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
