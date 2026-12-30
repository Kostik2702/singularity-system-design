// @vitest-environment node
// The actions of the user in a run.
import { vi } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { SCHEMA_D, SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import type { RawEntry } from '@tests/storage/stale-project/support';
import { docOf, guardOf } from '@tests/editor/stale-project/move';
import { last, json, flat } from './documents';
import type { Kind, Step } from './draw';
import type { Sheet, Doc, Turn, CameBack } from './shapes';
import type { EndRulesPart } from './end-rules';

export function createActions(scope: EndRulesPart) {
  const {
    autosave,
    changes,
    foundSheet,
    givenUp,
    givenUpAt,
    halfLoaded,
    hasX,
    isHalf,
    judgeEvents,
    judgeLeft,
    lacking,
    manifest,
    meddler,
    note,
    rest,
    returns,
    room,
    saveAsked,
    saving,
    stage,
    theirSheet,
    title,
    wait,
  } = scope;

  const waitQuestion = async (out: () => boolean) => {
    const isBusy = () => stage.session.getSnapshot().isBusy;

    for (let index = 0; index < 2000; index += 1) {
      if (out() || stage.question() !== null || !isBusy()) {
        return;
      }

      await vi.advanceTimersByTimeAsync(5);
    }
  };

  /** Who took the entry out last: a window that drops it itself is not forgiven. */
  const noteDiscard = async () => {
    const taken = meddler.now.events.findLast(
      (event) => event.path === manifest && hasX(event.before) && !hasX(event.after),
    );

    if (taken?.who !== 'outside') {
      lacking.isSet = false;

      return;
    }

    lacking.isSet = !(await room.entries()).some((listedEntry) => listedEntry.id === SCHEMA_X.id);
  };

  const giveAnswer = async (step: Step) => {
    if (step.answer === 'discard') {
      if (!stage.open().persistence.hasSettledContracts()) {
        givenUp.isSet = true;
      }

      await noteDiscard();
    }

    if (step.answer === 'save') {
      saving.isSet = true;
    }

    stage.session.answerLeave(step.answer);
  };

  const answered = async (step: Step, out: () => boolean): Promise<'out' | 'stays' | string> => {
    for (let i = 0; i < 4; i += 1) {
      await wait(new Promise<void>((resolve) => setTimeout(resolve, 20)));
      await waitQuestion(out);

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
        note('"Don’t save" is closed');
      }

      if (i > 0 || (isClosed && step.answer === 'discard')) {
        stage.session.answerLeave('cancel');
        await vi.advanceTimersByTimeAsync(20);

        return 'stays';
      }

      await giveAnswer(step);
    }

    return 'stays';
  };

  const isRacedAt = (entry: RawEntry, at: number) => {
    // Changed right at the write of project.json that brings X back: no call of the window lies between
    const windowContractsPath = room.path(contractsFileOf(entry.file));
    const calls = meddler.now.events.filter((event) => event.who === 'window' && event.at < at);
    const seen = last(calls)?.at ?? 0;

    return meddler.now.events.some((event) => {
      const isBetween = event.at > seen && event.at < at;

      return event.who === 'outside' && event.path === windowContractsPath && isBetween;
    });
  };

  const judgeCameBack = async (turn: Turn, { entry, at }: CameBack): Promise<string | null> => {
    const { label, doc, isPressed } = turn;
    const there = json(await room.get(contractsFileOf(entry.file)).catch(() => null));
    const sheetFile = room.path(entry.file);
    // Refused before, that save goes on here: over the sheet of X what lies there stays
    const isLaidByOther = changes(room.path(contractsFileOf(entry.file)))?.who === 'outside';
    const isStaying = isPressed && isLaidByOther && foundSheet(sheetFile, { isStillNeeded: true });

    if (isStaying) {
      note('created, what lay there stays');
    } else if (flat(there) === flat(doc)) {
      note('created, X came back whole');
    } else if (isRacedAt(entry, at)) {
      note('let: the contracts were changed right at the write of project.json');
    } else {
      return `${label}: X came back without its contracts, and is closed`;
    }

    return null;
  };

  /** X came back with this action, after all the other program did. */
  const isSeenBack = (at: number, from: number) => {
    const outsideAt = meddler.now.events.findLast((event) => event.who === 'outside')?.at ?? 0;

    return at > outsideAt && at >= (meddler.now.events[from]?.at ?? Infinity);
  };

  const judgeCreated = async (turn: Turn): Promise<string | null> => {
    const { from, isSettled, doc } = turn;
    // K-8: X is not on the screen any more, so what came back with this action has its contracts
    const entry = (await room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);
    const at = last(returns())?.at ?? 0;

    if (givenUp.isSet) {
      note('created, the contracts were given up');

      return null;
    }

    const isWhole = isSettled && doc !== null;

    if (entry && isWhole && isSeenBack(at, from)) {
      return judgeCameBack(turn, { entry, at });
    }

    return null;
  };

  const create = async (turn: Turn): Promise<string | null> => {
    const { step, i, label, session } = turn;
    let isMade = false;
    const making = stage.session.create(`n${i}`).then(() => {
      isMade = true;

      return isMade;
    });
    const how = await answered(step, () => isMade);

    await wait(making);

    if (!['out', 'stays'].includes(how)) {
      return `${label}: ${how}`;
    }

    if (stage.open() === session) {
      return null;
    }

    turn.isEnded = true;
    note('created, and it opened');

    return judgeCreated(turn);
  };

  const readAgain = async (turn: Turn): Promise<string | null> => {
    const { from, isSettled, step } = turn;

    if (stage.open().schemaId !== SCHEMA_X.id) {
      turn.isOver = true;

      return judgeEvents(from, isSettled, step.kind);
    }

    await stage.open().contracts.enter();

    if (docOf(stage) === null) {
      turn.isOver = true;

      return judgeEvents(from, isSettled, step.kind);
    }

    // The window has now what the disk had
    theirSheet.isSet = true;
    halfLoaded.isSet = isHalf(
      stage.editor().schema as unknown as Sheet,
      docOf(stage) as unknown as Doc,
    );

    return null;
  };

  const toOtherAndBack = async (turn: Turn): Promise<string | null> => {
    const { step, label } = turn;

    stage.session.select(SCHEMA_Z.id);
    const how = await answered(step, () => stage.open().schemaId === SCHEMA_Z.id);

    if (!['out', 'stays'].includes(how)) {
      return `${label}: ${how}`;
    }

    if (how === 'stays') {
      return null;
    }

    if (lacking.isSet) {
      givenUpAt.now = meddler.now.now();
    }

    if (step.answer === 'discard') {
      const half = await judgeLeft();

      if (half !== null) {
        return `${label}: ${half}`;
      }
    }

    await rest();
    meddler.now.arm([], []);
    stage.session.select(SCHEMA_X.id);
    await vi.advanceTimersByTimeAsync(50);

    return readAgain(turn);
  };

  const leave = async (turn: Turn): Promise<string | null> => {
    const { step, label } = turn;

    stage.session.leave();
    const how = await answered(step, () => stage.onLeave.mock.calls.length > 0);

    if (!['out', 'stays'].includes(how)) {
      return `${label}: ${how}`;
    }

    turn.isEnded = how === 'out';

    return null;
  };

  const closeWindow = async (turn: Turn): Promise<string | null> => {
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
  };

  const save = async ({ label }: Turn) => {
    const isEnded = await wait(saveAsked());

    return isEnded ? null : `${label}: the save does not end`;
  };

  const ending = async (label: string, action: Promise<unknown>) => {
    const isEnded = await wait(action);

    return isEnded ? null : `${label}: does not end`;
  };

  const renameX = ({ label, i }: Turn) => ending(label, stage.session.rename(SCHEMA_X.id, `n${i}`));
  const renameOther = ({ label, i }: Turn) =>
    ending(label, stage.session.rename(SCHEMA_Z.id, `n${i}`));
  const deleteSpare = ({ label }: Turn) => ending(label, stage.session.remove(SCHEMA_D.id));

  const deleteX = async (turn: Turn) => {
    const wrong = await ending(turn.label, stage.session.remove(SCHEMA_X.id));

    turn.isGone = wrong === null && stage.open() !== turn.session;

    return wrong;
  };

  const actions: Record<Kind, (turn: Turn) => Promise<string | null> | void> = {
    sheet: ({ i }) => {
      stage.move(100 + i);
    },
    field: () => {
      title.now += 1;
      stage.retitle(`t${title.now}`);
    },
    reverse: () => {
      stage.reverse();
    },
    undo: () => {
      stage.editor().undo();
    },
    redo: () => {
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

  return { ...scope, actions };
}

export type ActionsPart = ReturnType<typeof createActions>;
