// Random runs over a disk where any call may stop or be refused.
// See docs/code/testing.md, "tests/editor/held: random runs".
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { A, calm, createWorld, type World } from './support';
import { mountMouse, type Mouse } from './sheet-press';

const RUNS = 1500;
const STEPS = 14;

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** What a run draws from its seed and writes down to be read after a failure. */
interface Dice {
  random: () => number;
  pick: (total: number) => number;
  trace: string[];
  say: (what: string) => string;
}

function createDice(seed: number): Dice {
  const random = mulberry32(seed);
  const trace: string[] = [];

  return {
    random,
    pick: (total) => Math.floor(random() * total),
    trace,
    say: (what) => `seed ${seed}: ${what}\n${trace.join(' | ')}`,
  };
}

/** A run over one world: the disk calls that stand are let go in a random order. */
interface Run extends Dice {
  world: World;
  idX: string;
  parked: (() => void)[];
  isChaos: boolean;
}

function createRun(dice: Dice, world: World): Run {
  return { ...dice, world, idX: world.now().session!.schemaId, parked: [], isChaos: true };
}

function park(run: Run): Promise<void> {
  return new Promise<void>((go) => run.parked.push(go));
}

function releaseSome(run: Run, share: number) {
  while (run.parked.length > 0 && run.random() < share) {
    run.parked.splice(run.pick(run.parked.length), 1)[0]!();
  }
}

interface Drain {
  turns: number;
  isDone: () => boolean;
}

/** Lets every standing call go until the run has nothing left to do, 60 rounds at most. */
async function drain(run: Run, { turns, isDone }: Drain) {
  for (let i = 0; i < 60; i += 1) {
    while (run.parked.length > 0) {
      run.parked.shift()!();
    }

    await calm(turns);

    if (isDone()) {
      break;
    }
  }

  await calm();
}

/** Records a broken rule: thrown inside a subscriber it would be swallowed. */
function check(run: Run & { problems: string[] }, isTrue: boolean, what: string) {
  if (!isTrue) {
    run.problems.push(run.say(what));
  }
}

async function namesInFileX(world: World): Promise<string[]> {
  const file = (await world.files.json('schemas/x.json')) as { nodes: { name: string }[] };

  return file.nodes.map((node) => node.name);
}

function namesOnSheet(world: World): string[] {
  const { nodes } = world.now().session!.store.getState().schema;

  return Object.values(nodes).map((node) => node.name);
}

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
  // what did not open because of a failure is mostly clicked again
  const isSame = isStopped(run) && isRowChosen(run) && step % 3 > 0;
  const id: string = isSame ? run.wayOut! : row;

  run.trace.push(`choose ${run.world.nameOf(id) ?? 'gone'}`);

  // a schema that is to be deleted by then is another story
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
    // the last one may be told a few turns later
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

function endHold(run: Run & { holds: (() => void)[] }) {
  run.trace.push('end');
  run.holds.shift()?.();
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

  // a way out that went over the notice takes it off, as any click does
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

  // a failure, the end of its choice and the same choice again rarely fit in one queue: turn/random.test.ts has more
  for (const [what, times] of Object.entries(met)) {
    expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(
      what === 'sameAfterARefusal' ? 0 : RUNS / 100,
    );
  }
}, 240_000);

/** How often the runs with unsaved changes met what they are for. */
const kept = {
  closedEarly: 0,
  editedInCreation: 0,
  refused: 0,
  writing: 0,
  asked: 0,
  discarded: 0,
  creationFailed: 0,
  leftX: 0,
  windowClosed: 0,
};

/** The runs where X has unsaved changes; what must hold is in docs/code/testing.md. */
interface UnsavedRun extends Run {
  isAutosaveOn: boolean;
  isXRefused: boolean;
  isNewRefused: boolean;
  /** The names of the nodes the user has put into X and has not given up. */
  owed: string[];
  given: number;
  /** "Don't save" was the last word about these changes. */
  isAllowed: boolean;
  hasLeft: boolean;
  shownSession: ReturnType<World['now']>['session'];
  creation: 'runs' | 'ok' | 'failed';
  isHeld: boolean;
  holds: (() => void)[];
  hasBegun: boolean;
  others: string[];
}

async function createUnsavedRun(seed: number): Promise<UnsavedRun> {
  const dice = createDice(seed);
  const isAutosaveOn = dice.random() < 0.35;
  const world = await createWorld({ autosave: isAutosaveOn });
  const base = createRun(dice, world);
  const isXRefused = isAutosaveOn && dice.random() < 0.7;
  const isNewRefused = dice.random() < 0.15;

  dice.trace.push(`autosave ${isAutosaveOn}, X refused ${isXRefused}, Z refused ${isNewRefused}`);

  return {
    ...base,
    isAutosaveOn,
    isXRefused,
    isNewRefused,
    owed: [],
    given: 0,
    isAllowed: false,
    hasLeft: false,
    shownSession: null,
    creation: 'runs',
    isHeld: false,
    holds: [],
    hasBegun: false,
    others: [A.id, world.entryB.id],
  };
}

function isWriteRefused(run: UnsavedRun, path: string): boolean {
  if (run.isXRefused && path.endsWith('schemas/x.json')) {
    return true;
  }

  return run.isNewRefused && path.endsWith('zulu.json');
}

function refuseChosenFiles(run: UnsavedRun) {
  run.world.disk.before = async (op, path, stage) => {
    if (stage !== 'call') {
      return;
    }

    if (run.isChaos && run.random() < 0.5) {
      await park(run);
    }

    if (op !== 'writeText') {
      return;
    }

    if (isWriteRefused(run, path)) {
      throw new StorageError('io', 'refused', { path });
    }
  };
}

function addNode(run: UnsavedRun) {
  run.given += 1;
  run.world.addNode(`M${run.given}`);

  if (run.world.now().session!.schemaId !== run.idX) {
    return;
  }

  run.owed.push(`M${run.given}`);
  run.isAllowed = false;
  run.trace.push(`edit M${run.given}`);
}

function watchLeftX(run: UnsavedRun) {
  const { session } = run.world.now();

  if (session === run.shownSession) {
    return;
  }

  run.trace.push(`OPEN ${run.world.nameOf(session?.schemaId)}`);

  if (run.shownSession?.schemaId === run.idX) {
    kept.leftX += 1;

    if (run.isAllowed) {
      run.owed = [];
    }
  }

  run.shownSession = session;
}

function watchProjectLeft(run: UnsavedRun) {
  run.world.onLeave.mockImplementation(() => {
    run.trace.push('LEFT');
    run.hasLeft = true;

    if (run.isAllowed) {
      run.owed = [];
    }
  });
}

const ANSWERS = ['save', 'discard', 'cancel'] as const;

function answerQuestion(run: UnsavedRun) {
  if (run.world.now().leaveQuestion === null) {
    return;
  }

  kept.asked += 1;
  const what = ANSWERS[run.pick(3)]!;

  run.trace.push(what);

  if (what === 'discard') {
    kept.discarded += 1;
    run.isAllowed = run.world.now().session?.schemaId === run.idX;
  }

  run.world.session.answerLeave(what);
}

/** On the screen or on the disk, or given up by the answer. */
async function expectNothingLost(run: UnsavedRun, when: string) {
  const { session } = run.world.now();
  const written = await namesInFileX(run.world);
  const isOnScreen = session?.schemaId === run.idX && !run.hasLeft;
  const shown = isOnScreen ? namesOnSheet(run.world) : [];
  const there = [...written, ...shown];

  expect(
    run.owed.filter((name) => !there.includes(name)),
    run.say(`${when}: changes of X are gone without a word`),
  ).toEqual([]);
}

async function settleUnsaved(run: UnsavedRun) {
  run.isChaos = false;
  await drain(run, { turns: 12, isDone: () => !run.world.now().isBusy });
}

function dispatchButton(type: 'mousedown' | 'mouseup') {
  document.dispatchEvent(
    new MouseEvent(type, { bubbles: true, buttons: type === 'mousedown' ? 1 : 0 }),
  );
}

/** A change, and sometimes a write by a key, before the creation is confirmed. */
async function editBeforeCreation(run: UnsavedRun) {
  if (run.random() < 0.85) {
    addNode(run);
  }

  if (run.random() < 0.25) {
    run.trace.push('Ctrl+S');
    kept.writing += 1;
    void run.world.session.unsavedWork.save();
    await calm(1 + run.pick(6));

    if (run.random() < 0.7) {
      addNode(run);
    }
  }
}

function isClosedEarly(run: UnsavedRun, isCreated: boolean): boolean {
  if (!isCreated || run.holds.length !== 0 || !run.hasBegun) {
    return false;
  }

  return run.world.now().session!.persistence.hasUnsavedChanges();
}

function createOverUnsaved(run: UnsavedRun) {
  void run.world.session.create('Zulu').then((result) => {
    run.creation = result.ok ? 'ok' : 'failed';
    run.trace.push(`created: ${result.ok}`);

    if (run.isNewRefused && !result.ok) {
      kept.creationFailed += 1;
    }

    if (run.world.now().session?.schemaId !== run.idX) {
      return;
    }

    // "Don't save" was about this creation; the next way out of X has to ask again
    run.isAllowed = false;

    if (isClosedEarly(run, result.ok)) {
      kept.closedEarly += 1;
    }
  });
}

function canEditInCreation(run: UnsavedRun): boolean {
  const { isBusy, isUnlocked, session } = run.world.now();

  return Boolean(isBusy && isUnlocked) && session?.schemaId === run.idX;
}

function chooseOrLeave(run: UnsavedRun) {
  const way = run.pick(4);

  if (way > 2) {
    return;
  }

  run.trace.push(way < 2 ? 'choose' : 'leave');

  if (way < 2) {
    run.world.session.select(run.others[way]!);
  } else {
    run.world.session.leave();
  }
}

function closeAndCancel(run: UnsavedRun) {
  run.trace.push('close the window, "Cancel"');
  kept.windowClosed += 1;
  run.world.session.unsavedWork.holdDrafts?.();
  void run.world.session.unsavedWork
    .flush()
    .then(() => run.world.session.unsavedWork.releaseDrafts?.());
}

function beginHold(run: UnsavedRun) {
  run.trace.push('begin');
  run.hasBegun = true;
  run.holds.push(run.world.session.holdOpen!());
}

function editInCreation(run: UnsavedRun) {
  if (canEditInCreation(run)) {
    kept.editedInCreation += 1;
    addNode(run);
  }
}

function renameOther(run: UnsavedRun, step: number) {
  run.trace.push('rename Y');
  void run.world.session.rename(A.id, `N${step}`);
}

function closeSometimes(run: UnsavedRun) {
  if (run.random() < 0.3) {
    closeAndCancel(run);
  }
}

function takeUnsavedStep(run: UnsavedRun, step: number) {
  switch (run.pick(10)) {
    case 0:
    case 1:
    case 2:
      beginHold(run);
      break;
    case 3:
    case 4:
      endHold(run);
      break;
    case 5:
      editInCreation(run);
      break;
    case 6:
      renameOther(run, step);
      break;
    case 7:
      chooseOrLeave(run);
      break;
    case 8:
      closeSometimes(run);
      break;
    default:
      answerQuestion(run);
  }
}

async function actDuringCreation(run: UnsavedRun) {
  for (let step = 0; step < STEPS && run.creation === 'runs' && !run.hasLeft; step += 1) {
    takeUnsavedStep(run, step);

    if (run.isHeld && run.random() < 0.4) {
      run.trace.push('release');
      run.isHeld = false;
      dispatchButton('mouseup');
      await new Promise((done) => setTimeout(done, 0));
    }

    await calm(1 + run.pick(5));
    releaseSome(run, 0.5);
  }

  if (run.isHeld) {
    dispatchButton('mouseup');
  }
}

async function settleAndAnswer(run: UnsavedRun) {
  await settleUnsaved(run);
  answerQuestion(run);
  await settleUnsaved(run);
}

async function expectWaysOutKeepChanges(run: UnsavedRun) {
  const { world } = run;
  const zed = world.now().project.manifest.schemas.find((entry) => entry.name === 'Zulu')?.id;

  for (const way of [zed, run.others[run.pick(2)], run.idX, 'projects']) {
    if (way === undefined || run.hasLeft) {
      continue;
    }

    run.trace.push(`then ${world.nameOf(way) ?? way}`);

    if (way === 'projects') {
      world.session.leave();
    } else {
      world.session.select(way);
    }

    await settleAndAnswer(run);
    await expectNothingLost(run, `the way out, ${world.nameOf(way) ?? way}`);
  }
}

async function runUnsaved(seed: number): Promise<void> {
  const run = await createUnsavedRun(seed);
  const { world } = run;

  refuseChosenFiles(run);
  run.shownSession = world.now().session;
  world.session.subscribe(() => watchLeftX(run));
  watchProjectLeft(run);
  await editBeforeCreation(run);
  const isPressed = run.random() < 0.7;

  if (isPressed) {
    dispatchButton('mousedown');
  }

  run.trace.push(isPressed ? '"+" and a press' : '"+" and Enter');
  createOverUnsaved(run);
  run.isHeld = isPressed;
  await actDuringCreation(run);

  await new Promise((done) => setTimeout(done, 1));
  await settleAndAnswer(run);

  if (world.now().session?.persistence.lastError) {
    kept.refused += 1;
  }

  await expectNothingLost(run, 'after the creation');
  // then the ways out of what is open
  await expectWaysOutKeepChanges(run);
  expect(world.now().isBusy, run.say('something never ended')).toBe(false);
}

it(`${RUNS} random runs with unsaved changes`, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) {
    await runUnsaved(seed);
  }

  for (const [what, times] of Object.entries(kept)) {
    expect(times, `${what}: ${JSON.stringify(kept)}`).toBeGreaterThan(RUNS / 100);
  }
}, 240_000);

/** How often the runs with a gesture on the sheet met what they are for. */
const drawn = {
  wayOutInHand: 0,
  secondWay: 0,
  toProjects: 0,
  backToOpen: 0,
  savedInHand: 0,
  discardedInHand: 0,
  cancelled: 0,
  askedAfterRelease: 0,
  renamedInHand: 0,
  editedInHand: 0,
  writeInHand: 0,
  writingAtRelease: 0,
  secondButton: 0,
  releaseLost: 0,
  beside: 0,
  refused: 0,
  diskWaits: 0,
  autosaveOn: 0,
  autosaveOff: 0,
  arrived: 0,
};

/** The runs with a gesture on the sheet; what must hold is in docs/code/testing.md. */
interface DrawnRun extends Run {
  problems: string[];
  mouse: Mouse;
  isAutosaveOn: boolean;
  isXRefusing: boolean;
  /** A write of X was refused at least once. */
  isRefused: boolean;
  owed: string[];
  given: number;
  hasLeft: boolean;
  /** "Don't save" was the last word about the changes of X. */
  isGivenUp: boolean;
  hasSaved: boolean;
  /** The way out chosen last; null when "Cancel" has called it off. */
  goal: string | null;
  isBeside: boolean;
  isLink: boolean;
  isInHand: boolean;
  isAsked: boolean;
  shownSession: ReturnType<World['now']>['session'];
  ways: number;
}

async function createDrawnRun(seed: number): Promise<DrawnRun> {
  const dice = createDice(seed);
  const isAutosaveOn = dice.random() < 0.5;
  const isXRefusing = dice.random() < 0.2;
  const world = await createWorld({ autosave: isAutosaveOn });
  const base = createRun(dice, world);
  const mouse = mountMouse();

  dice.trace.push(`autosave ${isAutosaveOn}, X refused ${isXRefusing}`);
  drawn[isAutosaveOn ? 'autosaveOn' : 'autosaveOff'] += 1;

  return {
    ...base,
    problems: [],
    mouse,
    isAutosaveOn,
    isXRefusing,
    isRefused: false,
    owed: [],
    given: 0,
    hasLeft: false,
    isGivenUp: false,
    hasSaved: false,
    goal: null,
    isBeside: false,
    isLink: false,
    isInHand: false,
    isAsked: false,
    shownSession: null,
    ways: 0,
  };
}

function refuseSomeWritesOfX(run: DrawnRun) {
  run.world.disk.before = async (op, path, stage) => {
    if (stage !== 'call') {
      return;
    }

    if (run.isChaos && run.random() < 0.4) {
      drawn.diskWaits += 1;
      await park(run);
    }

    if (op !== 'writeText' || !path.endsWith('schemas/x.json')) {
      return;
    }

    if (!run.isXRefusing && !(run.isChaos && run.random() < 0.05)) {
      return;
    }

    run.isRefused = true;
    drawn.refused += 1;

    throw new StorageError('io', 'refused', { path });
  };
}

function isInX(run: DrawnRun): boolean {
  return !run.hasLeft && run.world.now().session?.schemaId === run.idX;
}

function isSheetLive(run: DrawnRun): boolean {
  return isInX(run) && (!run.world.now().isBusy || run.world.now().isUnlocked === true);
}

function addOnSheet(run: DrawnRun, what: string) {
  run.given += 1;
  const name = `M${run.given}`;

  run.trace.push(`${what} ${name}`);
  expect(isSheetLive(run), run.say(`the sheet of X does not take the ${what}`)).toBe(true);
  run.world.addNode(name);
  run.owed.push(name);
}

function watchQuestion(run: DrawnRun) {
  const { session, leaveQuestion } = run.world.now();

  if (leaveQuestion !== null && !run.isAsked) {
    run.trace.push('ASKED');
    const { persistence } = session!;

    check(run, persistence.underWay() === null, 'asked over a write under way');
    check(run, persistence.hasUnsavedChanges(), 'asked about nothing');
  }

  run.isAsked = leaveQuestion !== null;
}

function watchHeldX(run: DrawnRun) {
  watchQuestion(run);
  const { session } = run.world.now();

  if (session === run.shownSession) {
    return;
  }

  run.trace.push(`OPEN ${run.world.nameOf(session?.schemaId)}`);
  expect(run.isInHand, run.say('X is replaced under the hand')).toBe(false);

  if (run.shownSession?.schemaId === run.idX && run.isGivenUp) {
    run.owed = [];
  }

  run.shownSession = session;
}

function watchLeftUnderHand(run: DrawnRun) {
  run.world.onLeave.mockImplementation(() => {
    run.trace.push('LEFT');
    expect(run.isInHand, run.say('the project is left under the hand')).toBe(false);
    run.hasLeft = true;

    if (run.isGivenUp) {
      run.owed = [];
    }
  });
}

function countAnswer(run: DrawnRun, what: (typeof ANSWERS)[number]) {
  if (run.isInHand && what === 'save') {
    drawn.savedInHand += 1;
  }

  if (run.isInHand && what === 'discard') {
    drawn.discardedInHand += 1;
  }

  if (!run.isInHand) {
    drawn.askedAfterRelease += 1;
  }
}

function answerDrawn(run: DrawnRun) {
  if (run.world.now().leaveQuestion === null) {
    return;
  }

  const what = ANSWERS[run.pick(3)]!;

  run.trace.push(what);
  countAnswer(run, what);

  if (what === 'cancel') {
    drawn.cancelled += 1;
    run.goal = null;
  }

  if (what === 'save') {
    run.hasSaved = true;
  }

  run.isGivenUp = what === 'discard';
  run.world.session.answerLeave(what);
}

function countWayOut(run: DrawnRun, to: string) {
  run.ways += 1;

  if (run.isInHand) {
    drawn.wayOutInHand += 1;
  }

  if (run.ways > 1) {
    drawn.secondWay += 1;
  }

  if (to === 'projects') {
    drawn.toProjects += 1;
  }

  if (to === run.idX) {
    drawn.backToOpen += 1;
  }
}

function chooseWayOut(run: DrawnRun) {
  const { world, idX } = run;
  const to = [A.id, world.entryB.id, idX, 'projects'][run.pick(4)]!;

  // the open one, chosen first, is no way out
  if (to === idX && run.ways === 0) {
    return;
  }

  // under a question no row can be pressed
  if (world.now().leaveQuestion !== null) {
    return;
  }

  countWayOut(run, to);
  run.trace.push(`choose ${world.nameOf(to) ?? to}`);
  run.goal = to;

  if (to === 'projects') {
    world.session.leave();
  } else {
    world.session.select(to);
  }
}

function renameInHand(run: DrawnRun, step: number) {
  if (run.isLink) {
    return;
  }

  run.trace.push('rename Y');
  drawn.renamedInHand += 1;
  void run.world.session.rename(A.id, `N${step}`);
}

/** A key on the sheet; a renaming under way may have closed it. */
function canTakeKey(run: DrawnRun): boolean {
  return isSheetLive(run) && run.world.now().leaveQuestion === null;
}

function editByKey(run: DrawnRun) {
  if (!canTakeKey(run)) {
    return;
  }

  drawn.editedInHand += 1;
  // after "Don't save" it goes with the rest
  addOnSheet(run, 'key');
}

async function pressRightBeside(run: DrawnRun) {
  run.trace.push('the right button beside the sheet');
  drawn.secondButton += 1;
  await run.mouse.down('list', 'right');
  run.mouse.move('node');
  await run.mouse.up({ button: 'right' });
}

function saveByKey(run: DrawnRun) {
  if (!canTakeKey(run)) {
    return;
  }

  run.trace.push('Ctrl+S');

  if (run.ways > 0) {
    drawn.writeInHand += 1;
  }

  run.hasSaved = true;
  void run.world.session.unsavedWork.save();
}

/** Gives a promise only for a step that has to be waited for: an extra wait would change the order of the run. */
function takeDrawnStep(run: DrawnRun, step: number): Promise<void> | undefined {
  switch (step === 0 ? 0 : run.pick(10)) {
    case 0:
    case 1:
      chooseWayOut(run);
      break;
    case 2:
    case 3:
      answerDrawn(run);
      break;
    case 4:
      renameInHand(run, step);
      break;
    case 5:
      editByKey(run);
      break;
    case 6:
      return pressRightBeside(run);
    case 7:
      saveByKey(run);
      break;
    default:
      run.mouse.move();
  }

  return undefined;
}

/** What the released gesture puts into X. */
function dropIntoX(run: DrawnRun) {
  if (run.isLink) {
    addOnSheet(run, 'link');
  } else {
    // a node that is dragged gets there past a closed sheet
    run.given += 1;
    run.trace.push(`drop M${run.given}`);
    expect(isInX(run), run.say('X does not take the node')).toBe(true);
    run.world.addNode(`M${run.given}`);
    run.owed.push(`M${run.given}`);
  }

  run.isInHand = false;
}

async function releaseInX(run: DrawnRun) {
  if (run.random() < 0.1) {
    // the change of a lost release is lost without a way out too
    run.trace.push('the release is lost, a move');
    drawn.releaseLost += 1;
    run.mouse.lose();
    await calm(20);
    expect(isInX(run), run.say('X is not open before the move')).toBe(true);
    run.isInHand = false;
    run.mouse.move();
  } else {
    await run.mouse.up({ drop: () => dropIntoX(run) });
  }
}

/**
 * The steps under the button and its release, in one function: a wait between them would let a released disk call
 * draw from the generator first, and the seed would no longer give the same run.
 */
async function actAndRelease(run: DrawnRun) {
  run.isInHand = true;
  const steps = 3 + run.pick(6);

  for (let step = 0; step < steps; step += 1) {
    const pressing = takeDrawnStep(run, step);

    if (pressing !== undefined) {
      await pressing;
    }

    await calm(1 + run.pick(4));
    releaseSome(run, 0.6);
  }

  expect(isInX(run), run.say('X is not open at the release')).toBe(true);

  if (run.ways > 0 && run.world.now().session!.persistence.underWay() !== null) {
    drawn.writingAtRelease += 1;
  }

  await releaseInX(run);
}

async function expectBesideKeepsNobody(run: DrawnRun) {
  const { world, say } = run;

  drawn.beside += 1;
  run.isChaos = false;
  world.session.select(A.id);

  for (let i = 0; i < 10; i += 1) {
    while (run.parked.length > 0) {
      run.parked.shift()!();
    }

    await calm(12);
  }

  if (world.now().leaveQuestion === null) {
    expect(world.open(), say('a press beside the sheet keeps X')).toBe('Y');
  } else {
    expect(run.owed.length, say('a question about nothing')).toBeGreaterThan(0);
  }

  await run.mouse.up();
  world.session.dispose();
}

async function settleDrawn(run: DrawnRun) {
  await drain(run, { turns: 12, isDone: () => !run.world.now().isBusy });
}

async function answerToTheEnd(run: DrawnRun) {
  run.isChaos = false;
  await settleDrawn(run);

  for (let i = 0; i < 4 && run.world.now().leaveQuestion !== null; i += 1) {
    answerDrawn(run);
    await settleDrawn(run);
  }
}

async function expectChangesKept(run: DrawnRun) {
  const written = await namesInFileX(run.world);
  const shown = isInX(run) ? namesOnSheet(run.world) : [];

  expect(
    run.owed.filter((name) => ![...written, ...shown].includes(name)),
    run.say('changes of X are gone without a word'),
  ).toEqual([]);

  if (!run.isAutosaveOn && !run.hasSaved) {
    expect(
      written.filter((name) => name.startsWith('M')),
      run.say('written unasked with autosave off'),
    ).toEqual([]);
  }
}

function expectWayOutReached(run: DrawnRun) {
  const { session, leaveQuestion, notice } = run.world.now();

  if (run.goal === null || run.isRefused || leaveQuestion !== null) {
    return;
  }

  drawn.arrived += 1;

  if (run.goal === 'projects') {
    expect(run.hasLeft, run.say('has not left')).toBe(true);
  } else {
    expect(session?.schemaId, run.say(`the last choice is not open, ${notice?.kind}`)).toBe(
      run.goal,
    );
  }
}

function pressedOn(run: DrawnRun): string {
  if (run.isBeside) {
    return 'a press beside the sheet';
  }

  if (run.isLink) {
    return 'a link in hand';
  }

  return 'a node in hand';
}

async function runDrawn(seed: number): Promise<void> {
  const run = await createDrawnRun(seed);
  const { world, say } = run;

  refuseSomeWritesOfX(run);
  run.isBeside = run.random() < 0.1;
  run.shownSession = world.now().session;
  world.session.subscribe(() => watchHeldX(run));
  watchLeftUnderHand(run);

  if (run.random() < 0.3) {
    addOnSheet(run, 'edit');
  }

  // a new link needs the sheet live at the release; a renaming closes it by its own rule
  run.isLink = run.random() < 0.4;
  run.trace.push(pressedOn(run));
  await run.mouse.down(run.isBeside ? 'list' : 'node');

  if (run.isBeside) {
    await expectBesideKeepsNobody(run);

    return;
  }

  await actAndRelease(run);
  await answerToTheEnd(run);
  expect(run.problems).toEqual([]);
  const { isBusy, isUnlocked } = world.now();

  expect([isBusy, isUnlocked === true], say('something never ended')).toEqual([false, false]);
  await expectChangesKept(run);
  expectWayOutReached(run);
  world.session.dispose();
}

it.each([1, 100_001, 200_001])(
  `${RUNS} random runs with a gesture on the sheet, from seed %i`,
  async (from) => {
    for (const what of Object.keys(drawn) as (keyof typeof drawn)[]) {
      drawn[what] = 0;
    }

    for (let seed = from; seed < from + RUNS; seed += 1) {
      await runDrawn(seed);
    }

    for (const [what, times] of Object.entries(drawn)) {
      expect(times, `${what}: ${JSON.stringify(drawn)}`).toBeGreaterThan(RUNS / 100);
    }
  },
  240_000,
);

/** How often the runs with an operation confirmed under a gesture met what they are for. */
const inHandMet = {
  renamed: 0,
  removedOther: 0,
  removedOpen: 0,
  created: 0,
  createdUnderPress: 0,
  queued: 0,
  releasedInOperation: 0,
  pressedAgain: 0,
  lost: 0,
  refused: 0,
  otherButton: 0,
  keptX: 0,
  openedNew: 0,
  changed: 0,
};

/** The runs with operations under a gesture; what must hold is in docs/code/testing.md. */
interface OperationRun extends Run {
  problems: string[];
  mouse: Mouse;
  isRefused: boolean;
  isHeld: boolean;
  isXGone: boolean;
  isCreationAsked: boolean;
  hasChangedSince: boolean;
  /** The new schema is not opened over what is confirmed during the creation. */
  hasConfirmedSince: boolean;
  isCreating: boolean;
  pending: number;
  owed: string[];
}

async function createOperationRun(seed: number): Promise<OperationRun> {
  const dice = createDice(seed);
  const world = await createWorld();

  return {
    ...createRun(dice, world),
    problems: [],
    mouse: mountMouse(),
    isRefused: false,
    isHeld: false,
    isXGone: false,
    isCreationAsked: false,
    hasChangedSince: false,
    hasConfirmedSince: false,
    isCreating: false,
    pending: 0,
    owed: [],
  };
}

function refuseSomeProjectWrites(run: OperationRun) {
  run.world.disk.before = async (op, path, stage) => {
    if (!run.isChaos || stage !== 'call') {
      return;
    }

    if (run.random() < 0.5) {
      await park(run);
    }

    if (op === 'writeText' && path.endsWith('project.json') && run.random() < 0.05) {
      run.trace.push('refuse');
      run.isRefused = true;
      inHandMet.refused += 1;

      throw new StorageError('io', 'refused', { path });
    }
  };
}

function openId(run: OperationRun) {
  return run.world.now().session?.schemaId;
}

function isTakingMouse(run: OperationRun): boolean {
  return !run.world.now().isBusy || run.world.now().isUnlocked === true;
}

function watchUnderButton(run: OperationRun) {
  if (!run.isHeld || run.isXGone) {
    return;
  }

  check(run, openId(run) === run.idX, 'X is replaced under the button');
  check(run, isTakingMouse(run), 'the sheet is closed under the button');
}

async function press(run: OperationRun) {
  if (run.world.now().isBusy) {
    inHandMet.pressedAgain += 1;
  }

  run.isHeld = true;
  run.trace.push('press');
  await run.mouse.down('node');
}

function change(run: OperationRun) {
  const name = `M${run.owed.length}`;

  run.world.addNode(name);
  run.owed.push(name);
  inHandMet.changed += 1;

  if (run.isCreationAsked) {
    run.hasChangedSince = true;
  }
}

async function release(run: OperationRun) {
  const isEdit = run.random() < 0.5 && !run.isXGone && openId(run) === run.idX;

  run.isHeld = false;

  if (run.pending > 0) {
    inHandMet.releasedInOperation += 1;
  }

  run.trace.push(isEdit ? 'release with a change' : 'release');
  await run.mouse.up({ drop: isEdit ? () => change(run) : undefined });
}

interface Operation {
  label: string;
  start: () => Promise<{ ok: boolean }>;
}

function confirmByKey(run: OperationRun, { label, start }: Operation) {
  run.trace.push(label);

  if (run.pending > 0) {
    inHandMet.queued += 1;
  }

  if (run.isCreating) {
    run.hasConfirmedSince = true;
  }

  run.pending += 1;
  void start().then((result) => {
    run.pending -= 1;
    run.trace.push(`${label}: ${result.ok}`);
  });
}

function renameByKey(run: OperationRun, step: number) {
  const { world } = run;

  inHandMet.renamed += 1;
  confirmByKey(run, {
    label: `rename ${step}`,
    start: () => world.session.rename([run.idX, A.id, world.entryB.id][run.pick(3)]!, `N${step}`),
  });
}

function removeAnother(run: OperationRun) {
  const { world } = run;

  inHandMet.removedOther += 1;
  confirmByKey(run, {
    label: 'remove another',
    start: () => world.session.remove(run.random() < 0.5 ? A.id : world.entryB.id),
  });
}

function removeX(run: OperationRun) {
  if (run.random() >= 0.3) {
    return;
  }

  inHandMet.removedOpen += 1;
  run.isXGone = true;
  confirmByKey(run, { label: 'remove X', start: () => run.world.session.remove(run.idX) });
}

/** A creation is taken only when nothing runs. */
function createByKey(run: OperationRun) {
  if (run.isCreationAsked || run.pending > 0 || run.world.now().isBusy) {
    return;
  }

  run.isCreationAsked = true;
  inHandMet.created += 1;

  if (run.isHeld) {
    inHandMet.createdUnderPress += 1;
  }

  confirmByKey(run, {
    label: 'create',
    start: () =>
      run.world.session.create('Zulu').finally(() => {
        run.isCreating = false;
      }),
  });
  run.isCreating = true;
}

async function pressRight(run: OperationRun) {
  inHandMet.otherButton += 1;
  await run.mouse.down('list', 'right');
  run.mouse.move('node');
  await run.mouse.up({ button: 'right' });
}

/** A sheet that is closed takes no press. */
function canPress(run: OperationRun): boolean {
  return !run.isHeld && isTakingMouse(run) && openId(run) === run.idX;
}

/** The steps of the button: a promise is given only for a step that has to be waited for. */
function takeButtonStep(run: OperationRun, choice: number): Promise<void> | undefined {
  if (choice === 6) {
    return run.isHeld ? release(run) : undefined;
  }

  if (choice === 7) {
    return canPress(run) ? press(run) : undefined;
  }

  if (choice === 8) {
    return run.isHeld ? pressRight(run) : undefined;
  }

  if (run.isHeld) {
    run.mouse.move();
  }

  return undefined;
}

function takeOperationStep(run: OperationRun, step: number): Promise<void> | undefined {
  const choice = run.pick(10);

  switch (choice) {
    case 0:
    case 1:
      renameByKey(run, step);
      break;
    case 2:
      removeAnother(run);
      break;
    case 3:
      removeX(run);
      break;
    case 4:
    case 5:
      createByKey(run);
      break;
    default:
      return takeButtonStep(run, choice);
  }

  return undefined;
}

async function letGo(run: OperationRun) {
  if (!run.isHeld) {
    return;
  }

  if (run.random() < 0.1) {
    run.trace.push('lost, a move');
    inHandMet.lost += 1;
    run.isHeld = false;
    run.mouse.lose();
    run.mouse.move();
  } else {
    await release(run);
  }
}

/** In one function with the release, for the same reason as the runs with a gesture. */
async function actUnderGesture(run: OperationRun) {
  await press(run);
  const steps = 4 + run.pick(8);

  for (let step = 0; step < steps; step += 1) {
    const pressing = takeOperationStep(run, step);

    if (pressing !== undefined) {
      await pressing;
    }

    await calm(1 + run.pick(4));

    if (run.isHeld && !run.isXGone) {
      check(run, openId(run) === run.idX, 'X is not open under the button');
      check(run, isTakingMouse(run), 'the sheet does not take the mouse under the button');
    }

    releaseSome(run, 0.5);
  }

  run.isChaos = false;
  await letGo(run);
}

function isEverythingOver(run: OperationRun): boolean {
  const { isBusy, isUnlocked } = run.world.now();

  if (run.pending !== 0) {
    return false;
  }

  return !isBusy && isUnlocked !== true;
}

async function checkGestureWritten(run: OperationRun) {
  const written = await namesInFileX(run.world);

  check(
    run,
    run.owed.every((name) => written.includes(name)),
    'a change of the gesture is not on the disk',
  );
}

function checkWhichIsOpen(run: OperationRun) {
  const isMade = run.world.names().includes('Zulu');

  const isJudged = run.isCreationAsked && !run.isXGone && !run.isRefused;

  if (!isJudged || !isMade) {
    return;
  }

  if (run.hasChangedSince || run.hasConfirmedSince) {
    inHandMet.keptX += 1;
    check(run, openId(run) === run.idX, 'X with a change or a confirmed operation behind is left');
  } else if (openId(run) === run.idX) {
    run.problems.push(run.say('nothing changed X and the new schema is not open'));
  } else {
    inHandMet.openedNew += 1;
  }
}

async function runOperations(seed: number): Promise<void> {
  const run = await createOperationRun(seed);
  const { world } = run;

  refuseSomeProjectWrites(run);
  world.session.subscribe(() => watchUnderButton(run));
  await actUnderGesture(run);
  await drain(run, { turns: 12, isDone: () => !world.now().isBusy && run.pending === 0 });
  check(run, isEverythingOver(run), 'something never ended');
  // the autosave waits a while after the last change
  await world.session.unsavedWork.flush();
  await calm();

  if (!run.isXGone) {
    await checkGestureWritten(run);
  }

  checkWhichIsOpen(run);
  expect(run.problems[0], run.problems[0]).toBeUndefined();
  world.session.dispose();
}

it.each([1, 100_001, 958_000])(
  `${RUNS} random runs with operations under a gesture, from seed %i`,
  async (from) => {
    for (const what of Object.keys(inHandMet) as (keyof typeof inHandMet)[]) {
      inHandMet[what] = 0;
    }

    for (let seed = from; seed < from + RUNS; seed += 1) {
      await runOperations(seed);
    }

    for (const [what, times] of Object.entries(inHandMet)) {
      expect(times, `${what}: ${JSON.stringify(inHandMet)}`).toBeGreaterThan(RUNS / 100);
    }
  },
  240_000,
);
