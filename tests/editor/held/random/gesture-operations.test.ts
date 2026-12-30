// Random runs with names, deletions and a creation confirmed by keys while a button is held.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { A, calm, createWorld } from '@tests/editor/held/support';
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
} from './run';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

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
  // The autosave waits a while after the last change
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
