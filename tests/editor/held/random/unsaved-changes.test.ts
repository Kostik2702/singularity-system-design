// Random runs with unsaved changes: every change is shown, saved or given up by the user.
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
  namesInFileX,
  namesOnSheet,
  endHold,
  ANSWERS,
} from './run';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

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
  // Then the ways out of what is open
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
