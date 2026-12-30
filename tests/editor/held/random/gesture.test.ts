// Random runs with a gesture on the sheet: the held schema stays open and takes the change.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { A, calm, createWorld, type World } from '@tests/editor/held/support';
import { mountMouse, type Mouse } from '@tests/editor/held/sheet-press';
import {
  RUNS,
  createDice,
  type Run,
  createRun,
  park,
  releaseSome,
  drain,
  check,
  namesInFileX,
  namesOnSheet,
  ANSWERS,
} from './run';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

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

  // The open one, chosen first, is no way out
  if (to === idX && run.ways === 0) {
    return;
  }

  // Under a question no row can be pressed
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
  // After "Don't save" it goes with the rest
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
    // A node that is dragged gets there past a closed sheet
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
    // The change of a lost release is lost without a way out too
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

  // A new link needs the sheet live at the release; a renaming closes it by its own rule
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
