// Random runs over a disk where any call may stop or be refused.
// See docs/code/testing.md, "tests/editor/held: random runs".
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { A, calm, createWorld, type World } from '@tests/editor/held/support';
import {
  RUNS,
  STEPS,
  createDice,
  type Run,
  createRun,
  park,
  releaseSome,
  drain,
  check,
  endHold,
} from './run';

/** How often the runs met what they are for. */
const met = {
  confirmedInCreation: 0,
  confirmedInQueue: 0,
  twoOrMore: 0,
  deletedTwice: 0,
  deletedOpen: 0,
  creationFailed: 0,
  confirmedFailed: 0,
  heldToTheEnd: 0,
  openedNew: 0,
  left: 0,
  chosen: 0,
  wayOutCancelled: 0,
  chosenAfterAFailure: 0,
  sameAfterARefusal: 0,
  wentAfterAFailure: 0,
  createdInQueue: 0,
  windowClosed: 0,
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

interface QueueRun extends Run {
  problems: string[];
  /** The names of the project as the successful actions make them. */
  model: Map<string, string>;
  /** What is confirmed and not carried out yet, in the order of the presses. */
  waiting: string[];
  holds: (() => void)[];
  /** Second deletions of one schema: nothing is done for them. */
  again: Set<string>;
  /** The ids a deletion is asked for. */
  deletions: Set<string>;
  /** The failures told so far, and how many of them there were when the way out was chosen. */
  failures: number;
  chosenAt: number;
  told: ReturnType<World['now']>['notice'];
  wayOut: string | null;
  creation: 'runs' | 'ok' | 'failed';
  zed: string | null;
  shownSession: ReturnType<World['now']>['session'];
  confirmations: number;
}

function createQueueRun(run: Run): QueueRun {
  const { schemas } = run.world.now().project.manifest;

  return {
    ...run,
    problems: [],
    model: new Map(schemas.map((entry) => [entry.id, entry.name] as const)),
    waiting: [],
    holds: [],
    again: new Set<string>(),
    deletions: new Set<string>(),
    failures: 0,
    chosenAt: 0,
    told: run.world.now().notice,
    wayOut: null,
    creation: 'runs',
    zed: null,
    shownSession: run.world.now().session,
    confirmations: 0,
  };
}

function refuseSomeWrites(run: QueueRun) {
  run.world.disk.before = async (op, path, stage) => {
    if (!run.isChaos || stage !== 'call') {
      return;
    }

    if (run.random() < 0.45) {
      await park(run);
    }

    if (op === 'writeText' && run.random() < 0.04) {
      run.trace.push(`refuse ${path}`);

      throw new StorageError('io', 'refused', { path });
    }
  };
}

/** The last of the queue may be told a few turns after it is done; that it was done is seen at the end. */
function isToldLate(run: QueueRun): boolean {
  return run.waiting.filter((label) => !run.again.has(label)).length <= 1;
}

function hasFailed(run: QueueRun): boolean {
  return run.failures > 0;
}

/** A failure told after the way out was chosen. */
function isStopped(run: QueueRun): boolean {
  return run.failures > run.chosenAt;
}

function chooses(run: QueueRun, way: string) {
  run.wayOut = way;
  run.chosenAt = run.failures;

  if (run.failures > 0) {
    met.chosenAfterAFailure += 1;
  }
}

function expectNewOpened(run: QueueRun) {
  met.openedNew += 1;
  check(run, run.holds.length === 0, 'the new schema is opened over what is begun');
  check(run, run.waiting.length === 0, 'the new schema is opened over what is confirmed');
}

function expectChosenOpened(run: QueueRun, schemaId: string | undefined) {
  check(run, schemaId === run.wayOut, 'a schema nobody has chosen is opened');
  check(run, isToldLate(run), 'the way out does not go last');
  check(run, !isStopped(run), 'the way out goes after a failure that came later than the choice');

  if (hasFailed(run)) {
    met.wentAfterAFailure += 1;
  }

  met.chosen += 1;
}

function countToldFailure(run: QueueRun) {
  const { notice } = run.world.now();

  if (notice !== run.told && ['create', 'rename', 'delete'].includes(notice?.kind ?? '')) {
    run.failures += 1;
  }

  run.told = notice;
}

function findZulu(run: QueueRun) {
  const { schemas } = run.world.now().project.manifest;

  run.zed ??= schemas.find((entry) => entry.name === 'Zulu')?.id ?? null;
}

/** A schema opened by the deletion of the open one is nobody's choice. */
function expectOpenedFor(run: QueueRun, isByDeletion: boolean) {
  const schemaId = run.world.now().session?.schemaId;

  if (schemaId === run.zed && !isByDeletion && run.wayOut !== run.zed) {
    expectNewOpened(run);
  } else if (!isByDeletion) {
    expectChosenOpened(run, schemaId);
  }
}

function watchOpened(run: QueueRun) {
  const { session } = run.world.now();

  if (session === run.shownSession) {
    return;
  }

  const from = run.shownSession?.schemaId;

  run.shownSession = session;
  run.trace.push(`OPEN ${run.world.nameOf(session?.schemaId)}`);
  expectOpenedFor(run, from !== undefined && run.deletions.has(from));
}

function watchSession(run: QueueRun) {
  countToldFailure(run);
  findZulu(run);
  watchOpened(run);
}

function watchLeaving(run: QueueRun) {
  run.world.onLeave.mockImplementation(() => {
    run.trace.push('LEFT');
    check(run, run.wayOut === 'projects', 'left, though something else was chosen later');
    check(run, isToldLate(run), 'left before what was confirmed');
    check(run, !isStopped(run), 'left after a failure that came later than the choice');

    if (hasFailed(run)) {
      met.wentAfterAFailure += 1;
    }

    met.left += 1;
  });
}

interface Confirmation {
  what: 'rename' | 'remove';
  id: string;
  name: string;
  label: string;
}

function countConfirmation(run: QueueRun, { what, id, label }: Confirmation) {
  met[run.creation === 'runs' ? 'confirmedInCreation' : 'confirmedInQueue'] += 1;
  run.waiting.push(label);

  if (run.waiting.length > 1) {
    met.twoOrMore += 1;
  }

  if (what !== 'remove') {
    return;
  }

  if (run.deletions.has(id)) {
    met.deletedTwice += 1;
    run.again.add(label);
  }

  run.deletions.add(id);

  if (id === run.idX) {
    met.deletedOpen += 1;
  }
}

type Result = Awaited<ReturnType<World['session']['rename']>>;

function carriedOut(run: QueueRun, { what, id, name, label }: Confirmation, result: Result) {
  run.trace.push(`${label}: ${result.ok}`);
  check(run, run.waiting[0] === label, `${label} is not carried out in its turn`);
  run.waiting.splice(run.waiting.indexOf(label), 1);

  if (!result.ok) {
    met.confirmedFailed += 1;
    check(run, result.error !== null, `${label} is lost without a word`);
    check(run, run.world.now().notice !== null, `${label} failed and nothing is told`);
  } else if (what === 'remove') {
    run.model.delete(id);
  } else {
    check(run, run.model.has(id), `${label}: a deleted schema is renamed`);
    run.model.set(id, name);
  }
}

function confirm(run: QueueRun, what: 'rename' | 'remove') {
  const { world } = run;
  const created = run.zed === null ? [] : [run.zed];
  const ids = [run.idX, A.id, world.entryB.id, ...created];
  const id = ids[run.pick(ids.length)]!;

  run.confirmations += 1;
  const label = `${what} ${run.confirmations} ${world.nameOf(id) ?? 'gone'}`;
  const asked: Confirmation = { what, id, name: `N${run.confirmations}`, label };

  run.trace.push(label);
  countConfirmation(run, asked);
  const done = what === 'rename' ? world.session.rename(id, asked.name) : world.session.remove(id);

  void done.then((result) => carriedOut(run, asked, result));
}

function createZulu(run: QueueRun) {
  void run.world.session.create('Zulu').then((result) => {
    run.creation = result.ok ? 'ok' : 'failed';
    run.trace.push(`created: ${result.ok}`);

    if (result.ok) {
      run.model.set(run.zed!, run.model.get(run.zed!) ?? 'Zulu');
    } else {
      met.creationFailed += 1;
    }

    if (run.holds.length > 0) {
      met.heldToTheEnd += 1;
    }
  });
}

/** The way out chosen last is a row of the list. */
function isRowChosen(run: QueueRun): boolean {
  return run.wayOut !== null && run.wayOut !== 'projects';
}

function clickRow(run: QueueRun, step: number) {
  const row = [run.idX, A.id, run.world.entryB.id][run.pick(3)]!;
  // What did not open because of a failure is mostly clicked again
  const isSame = isStopped(run) && isRowChosen(run) && step % 3 > 0;
  const id: string = isSame ? run.wayOut! : row;

  run.trace.push(`choose ${run.world.nameOf(id) ?? 'gone'}`);

  // A schema that is to be deleted by then is another story
  if (run.deletions.has(id)) {
    return;
  }

  if (run.wayOut === id && isStopped(run)) {
    met.sameAfterARefusal += 1;
  }

  chooses(run, id);
  run.world.session.select(id);
}

function createSecond(run: QueueRun) {
  run.trace.push('create');
  met.createdInQueue += 1;

  void run.world.session.create('More').then((result) => {
    check(run, !result.ok && result.error === null, 'a second creation runs in the queue');
  });
}

function isCreationOver(run: QueueRun): boolean {
  if (run.zed !== null || run.world.now().notice?.kind === 'create') {
    return true;
  }

  return run.creation !== 'runs';
}

function closeWindow(run: QueueRun) {
  run.trace.push('close the window');
  met.windowClosed += 1;
  const already = [...run.waiting];
  const isBegun = run.creation === 'runs';

  void run.world.session.unsavedWork.flush().then(() => {
    const isOver = isCreationOver(run);

    check(run, !isBegun || isOver, 'the window does not wait for the creation');
    // The last one may be told a few turns later
    check(
      run,
      already.filter((line) => run.waiting.includes(line)).length <= 1,
      'the window does not wait for the queue',
    );
  });
}

function leaveSometimes(run: QueueRun) {
  if (run.random() < 0.4) {
    run.trace.push('leave');
    chooses(run, 'projects');
    run.world.session.leave();
  }
}

function takeQueueStep(run: QueueRun, step: number) {
  switch (run.pick(9)) {
    case 0:
    case 1:
      confirm(run, 'rename');
      break;
    case 2:
      confirm(run, 'remove');
      break;
    case 3:
      run.trace.push('begin');
      run.holds.push(run.world.session.holdOpen!());
      break;
    case 4:
      endHold(run);
      break;
    case 5:
      clickRow(run, step);
      break;
    case 6:
      leaveSometimes(run);
      break;
    case 7:
      createSecond(run);
      break;
    default:
      closeWindow(run);
  }
}

function isQueueFree(run: QueueRun): boolean {
  return run.creation !== 'runs' && run.waiting.length === 0;
}

async function expectAllCarriedOut(run: QueueRun) {
  const { world, say, waiting, model } = run;

  expect(run.problems[0], run.problems[0]).toBeUndefined();
  expect(
    [waiting, world.now().isBusy, run.creation === 'runs'],
    say('something never ended'),
  ).toEqual([[], false, false]);
  expect(world.names(), say('the list')).toEqual([...model.values()]);
  const onDisk = await world.onDisk();

  expect(onDisk, say('the disk')).toEqual([...model.values()]);
}

function isChosenToBeOpen(run: QueueRun): boolean {
  if (run.wayOut === null || run.wayOut === 'projects' || isStopped(run)) {
    return false;
  }

  return run.model.has(run.wayOut) && !run.deletions.has(run.idX);
}

function expectLeftAndTold(run: QueueRun) {
  const { world, say, wayOut } = run;

  if (wayOut === 'projects' && !isStopped(run)) {
    expect(world.onLeave, say('has not left')).toHaveBeenCalledTimes(1);
  }

  // A way out that went over the notice takes it off, as any click does
  if (isStopped(run) || (hasFailed(run) && wayOut === null)) {
    expect(world.now().notice, say('a failure is not on the screen')).not.toBeNull();
  }
}

function expectLastChoice(run: QueueRun) {
  const { world, say, wayOut } = run;
  const now = world.now().session?.schemaId ?? null;

  if (wayOut !== null && isStopped(run)) {
    met.wayOutCancelled += 1;
  }

  if (isChosenToBeOpen(run)) {
    expect(now, say('the chosen schema is not open')).toBe(wayOut);
  }

  expectLeftAndTold(run);

  if (now !== null) {
    expect(run.model.has(now), say('a deleted schema is open')).toBe(true);
  }
}

async function runQueue(seed: number): Promise<void> {
  const dice = createDice(seed);
  const world = await createWorld();
  const base = createRun(dice, world);
  const run = createQueueRun(base);

  refuseSomeWrites(run);
  world.session.subscribe(() => watchSession(run));
  watchLeaving(run);
  createZulu(run);

  for (let step = 0; step < STEPS && !isQueueFree(run); step += 1) {
    takeQueueStep(run, step);

    if (run.random() < 0.6) {
      await calm(1 + run.pick(4));
    }

    releaseSome(run, 0.5);
  }

  run.isChaos = false;
  await drain(run, { turns: 10, isDone: () => isQueueFree(run) && !world.now().isBusy });
  await expectAllCarriedOut(run);
  expectLastChoice(run);
}

it(`${RUNS} random runs`, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) {
    await runQueue(seed);
  }

  // A failure, the end of its choice and the same choice again rarely fit in one queue: turn/random.test.ts has more
  for (const [what, times] of Object.entries(met)) {
    expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(
      what === 'sameAfterARefusal' ? 0 : RUNS / 100,
    );
  }
}, 240_000);
