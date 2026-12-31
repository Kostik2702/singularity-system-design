// The actions of the user in a run.
import { vi } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { SCHEMA_D, SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import type { RawEntry } from '@tests/storage/stale-project/support';
import { docOf, guardOf } from '@tests/editor/stale-project/move';
import { GIVEN_UP, note } from './counts';
import { last, json, flat } from './documents';
import type { Kind, Step } from './draw';
import { isHalf, judgeLeft } from './end-rules';
import type { Sheet, Doc, Turn, CameBack, Run } from './shapes';
import { isSheetRefused } from './sheet-rules';
import { changes, endPasses, foundSheet, hasX, rest, returns, saveAsked, wait } from './watch';
import { judgeEvents } from './write-rules';

async function waitQuestion({ stage }: Run, out: () => boolean) {
  const isBusy = () => stage.session.getSnapshot().isBusy;

  for (let index = 0; index < 2000; index += 1) {
    if (out() || stage.question() !== null || !isBusy()) {
      return;
    }

    await vi.advanceTimersByTimeAsync(5);
  }
}

/** Who took the entry out last: a window that drops it itself is not forgiven. */
async function noteDiscard(run: Run) {
  const taken = run.meddler.events.findLast(
    (event) => event.path === run.manifest && hasX(event.before) && !hasX(event.after),
  );

  if (taken?.who !== 'outside') {
    run.isLacking = false;

    return;
  }

  run.isLacking = !(await run.room.entries()).some((listedEntry) => listedEntry.id === SCHEMA_X.id);
}

async function giveAnswer(run: Run, step: Step) {
  if (step.answer === 'discard') {
    if (!run.stage.open().persistence.hasSettledContracts()) {
      run.isGivenUp = true;
    }

    await noteDiscard(run);
  }

  if (step.answer === 'save') {
    run.isSaving = true;
  }

  run.stage.session.answerLeave(step.answer);
}

async function answered(
  run: Run,
  step: Step,
  out: () => boolean,
): Promise<'out' | 'stays' | string> {
  const { stage } = run;

  for (let i = 0; i < 4; i += 1) {
    await wait(new Promise<void>((resolve) => setTimeout(resolve, 20)));
    await waitQuestion(run, out);

    if (out()) {
      return 'out';
    }

    const question = stage.question();

    // Refused with a notice: a save or a load failed
    if (question === null) {
      return stage.session.getSnapshot().isBusy ? 'the way out hangs' : 'stays';
    }

    const isClosed = question.hasHalfSavedLink === true;

    if (isClosed) {
      note(run, '"Don’t save" is closed');
    }

    if (i > 0 || (isClosed && step.answer === 'discard')) {
      stage.session.answerLeave('cancel');
      await vi.advanceTimersByTimeAsync(20);

      return 'stays';
    }

    await giveAnswer(run, step);
  }

  return 'stays';
}

function isRacedAt({ meddler, room }: Run, entry: RawEntry, at: number) {
  // Changed right at the write of project.json that brings X back: no call of the window lies between
  const windowContractsPath = room.path(contractsFileOf(entry.file));
  const calls = meddler.events.filter((event) => event.who === 'window' && event.at < at);
  const seen = last(calls)?.at ?? 0;

  return meddler.events.some((event) => {
    const isBetween = event.at > seen && event.at < at;

    return event.who === 'outside' && event.path === windowContractsPath && isBetween;
  });
}

async function judgeCameBack(
  run: Run,
  turn: Turn,
  { entry, at }: CameBack,
): Promise<string | null> {
  const { label, doc, isPressed, step } = turn;
  const there = json(await run.room.get(contractsFileOf(entry.file)).catch(() => null));
  const sheetFile = run.room.path(entry.file);
  // Refused before, that save goes on here: over the sheet of X what lies there stays
  const isLaidByOther = changes(run, run.room.path(contractsFileOf(entry.file)))?.who === 'outside';
  const isStaying =
    isPressed && isLaidByOther && foundSheet(run, sheetFile, { isStillNeeded: true });

  if (isStaying) {
    note(run, 'created, what lay there stays');
  } else if (flat(there) === flat(doc)) {
    note(run, 'created, X came back whole');
  } else if (isRacedAt(run, entry, at)) {
    note(run, 'let: the contracts were changed right at the write of project.json');
  } else if (step.answer === 'discard' && isSheetRefused(run, sheetFile)) {
    note(run, GIVEN_UP);
  } else {
    return `${label}: X came back without its contracts, and is closed`;
  }

  return null;
}

/** X came back with this action, after all the other program did. */
function isSeenBack({ meddler }: Run, at: number, from: number) {
  const outsideAt = meddler.events.findLast((event) => event.who === 'outside')?.at ?? 0;

  return at > outsideAt && at >= (meddler.events[from]?.at ?? Infinity);
}

async function judgeCreated(run: Run, turn: Turn): Promise<string | null> {
  const { from, isSettled, doc } = turn;
  // `X` is not on the screen any more, so what came back with this action has its contracts
  const entry = (await run.room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);
  const at = last(returns(run))?.at ?? 0;

  if (run.isGivenUp) {
    note(run, 'created, the contracts were given up');

    return null;
  }

  const isWhole = isSettled && doc !== null;

  if (entry && isWhole && isSeenBack(run, at, from)) {
    return judgeCameBack(run, turn, { entry, at });
  }

  return null;
}

async function create(run: Run, turn: Turn): Promise<string | null> {
  const { stage } = run;
  const { step, i, label, session } = turn;
  let isMade = false;
  const making = stage.session.create(`n${i}`).then(() => {
    isMade = true;

    return isMade;
  });
  const how = await answered(run, step, () => isMade);

  await wait(making);

  if (!['out', 'stays'].includes(how)) {
    return `${label}: ${how}`;
  }

  if (stage.open() === session) {
    return null;
  }

  turn.isEnded = true;
  note(run, 'created, and it opened');

  return judgeCreated(run, turn);
}

async function readAgain(run: Run, turn: Turn): Promise<string | null> {
  const { stage } = run;

  if (stage.open().schemaId !== SCHEMA_X.id) {
    turn.isOver = true;

    return judgeEvents(run, turn);
  }

  await stage.open().contracts.enter();

  if (docOf(stage) === null) {
    turn.isOver = true;

    return judgeEvents(run, turn);
  }

  // The window has now what the disk had
  run.isSheetTheirs = true;
  run.openedAt = run.meddler.now();
  endPasses(run);
  run.isHalfLoaded = isHalf(
    stage.editor().schema as unknown as Sheet,
    docOf(stage) as unknown as Doc,
  );

  return null;
}

async function toOtherAndBack(run: Run, turn: Turn): Promise<string | null> {
  const { meddler, stage } = run;
  const { step, label } = turn;

  stage.session.select(SCHEMA_Z.id);
  const how = await answered(run, step, () => stage.open().schemaId === SCHEMA_Z.id);

  if (!['out', 'stays'].includes(how)) {
    return `${label}: ${how}`;
  }

  if (how === 'stays') {
    return null;
  }

  if (run.isLacking) {
    run.givenUpAt = meddler.now();
  }

  if (step.answer === 'discard') {
    const half = await judgeLeft(run);

    if (half !== null) {
      return `${label}: ${half}`;
    }
  }

  await rest(run);
  meddler.arm([], []);
  stage.session.select(SCHEMA_X.id);
  await vi.advanceTimersByTimeAsync(50);

  return readAgain(run, turn);
}

async function leave(run: Run, turn: Turn): Promise<string | null> {
  const { stage } = run;
  const { step, label } = turn;

  stage.session.leave();
  const how = await answered(run, step, () => stage.onLeave.mock.calls.length > 0);

  if (!['out', 'stays'].includes(how)) {
    return `${label}: ${how}`;
  }

  turn.isEnded = how === 'out';

  return null;
}

async function closeWindow({ autosave, stage }: Run, turn: Turn): Promise<string | null> {
  const { step, label } = turn;
  const { guard, close } = guardOf(stage, { isAutosaveOn: autosave });
  const closing = close();
  let isDone = false;
  let asked = 0;

  void closing.done.then(() => {
    isDone = true;
  });

  for (let index = 0; index < 2000 && !isDone; index += 1) {
    await vi.advanceTimersByTimeAsync(5);
    const state = guard.getState();

    if (!state.open || state.isBusy) {
      continue;
    }

    const isClosed = state.hasHalfSavedLink === true;

    asked += 1;
    guard.answer(asked > 1 || (isClosed && step.answer === 'discard') ? 'cancel' : step.answer);
  }

  if (!isDone) {
    return `${label}: the window does not close`;
  }

  turn.isEnded = !closing.stopped();

  return null;
}

async function save(run: Run, { label }: Turn) {
  const isEnded = await wait(saveAsked(run));

  return isEnded ? null : `${label}: the save does not end`;
}

async function ending(label: string, action: Promise<unknown>) {
  const isEnded = await wait(action);

  return isEnded ? null : `${label}: does not end`;
}

function renameX({ stage }: Run, { label, i }: Turn) {
  return ending(label, stage.session.rename(SCHEMA_X.id, `n${i}`));
}

function renameOther({ stage }: Run, { label, i }: Turn) {
  return ending(label, stage.session.rename(SCHEMA_Z.id, `n${i}`));
}

function deleteSpare({ stage }: Run, { label }: Turn) {
  return ending(label, stage.session.remove(SCHEMA_D.id));
}

async function deleteX({ stage }: Run, turn: Turn) {
  const wrong = await ending(turn.label, stage.session.remove(SCHEMA_X.id));

  turn.isGone = wrong === null && stage.open() !== turn.session;

  return wrong;
}

/** What the user does in a step, by its kind. */
export const ACTIONS: Record<Kind, (run: Run, turn: Turn) => Promise<string | null> | void> = {
  sheet: ({ stage }, { i }) => {
    stage.move(100 + i);
  },
  field: (run) => {
    run.title += 1;
    run.stage.retitle(`t${run.title}`);
  },
  reverse: ({ stage }) => {
    stage.reverse();
  },
  undo: ({ stage }) => {
    stage.editor().undo();
  },
  redo: ({ stage }) => {
    stage.editor().redo();
  },
  save,
  'rename X': renameX,
  'rename Z': renameOther,
  'delete D': deleteSpare,
  'delete X': deleteX,
  create,
  'to Z and back': toOtherAndBack,
  leave,
  close: closeWindow,
};
