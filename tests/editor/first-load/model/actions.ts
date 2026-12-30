// The actions of the user while the first schema is read.
import { vi } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { SchemaOperationResult } from '@/common/types/features/editor/session/project-session';
import { somethingBegun } from '@/features/editor/screen/project-session';
import { CONTRACTS_PATH_X, calm } from '@tests/editor/first-load/support';
import { track, thenTheClick } from './reads';
import { met, rare, pointer, type Model, pick, check, now } from './screen-model';

function someSchema(model: Model) {
  const { schemas } = now(model).project.manifest;

  return schemas[pick(model, schemas.length)]?.id;
}

function isIdle(model: Model) {
  return !now(model).isBusy && model.behind === 0 && now(model).leaveQuestion === null;
}

function beginAsking(model: Model) {
  if (isIdle(model)) {
    model.asked = { chosen: new Set(), isCreated: false, removed: new Set() };
  }
}

function isInTurn(model: Model) {
  return now(model).isBusy || model.behind > 0;
}

function takeItsTurn(model: Model, what: string, done: Promise<SchemaOperationResult>) {
  model.behind += 1;

  void done.then((result) => {
    model.behind -= 1;
    check(model, result.ok || result.error !== null, `${what} behind an action is lost`);
  });
}

function handleDeleted(model: Model, id: string, result: SchemaOperationResult) {
  model.deletions.set(id, model.deletions.get(id)! - 1);
  // A second yes about a schema that is deleted already is passed over
  check(
    model,
    result.ok || !model.removed.has(id),
    `the second deletion of ${id} is not passed over`,
  );

  if (result.ok) {
    model.removed.add(id);
  } else if (model.deletions.get(id) === 0) {
    model.asked.removed.delete(id);
  }
}

function noteQueuedDeletion(model: Model, id: string, done: Promise<SchemaOperationResult>) {
  met.deletedBehindAnAction += 1;

  if (now(model).leaveQuestion !== null) {
    rare.deletedUnderTheQuestionBehind += 1;
  }

  takeItsTurn(model, `the deletion of ${id}`, done);
}

function removeSchema(model: Model, id: string) {
  const isQueued = isInTurn(model);
  const isRun = isIdle(model) || isQueued || now(model).leaveQuestion !== null;

  beginAsking(model);

  if (!isRun) {
    track(model, model.session.remove(id));

    return;
  }

  if (id === CONTRACTS_PATH_X.id && now(model).isLoading) {
    met.deletedWhileAwaited += 1;
  }

  model.asked.removed.add(id);
  const done = track(model, model.session.remove(id));

  if (isQueued) {
    noteQueuedDeletion(model, id, done);
  }

  // Two deletions of one schema may wait: the refusal of the first leaves the second asked for
  model.deletions.set(id, (model.deletions.get(id) ?? 0) + 1);
  void done.then((result) => handleDeleted(model, id, result));
}

function answerTheQuestion(model: Model) {
  const answer = (['save', 'discard', 'cancel'] as const)[pick(model, 3)]!;

  model.trace.push(answer);

  if (answer === 'discard') {
    met.discarded += 1;
    // When the way out does not happen after all, the schema stays open and must still show its edits
    model.discarded.add(now(model).session!);
  }

  model.session.answerLeave(answer);
}

function chooseSchema(model: Model) {
  const id = someSchema(model);

  if (id === undefined) {
    return;
  }

  model.trace.push(`select ${id}`);
  beginAsking(model);
  model.asked.chosen.add(id);

  if (id === CONTRACTS_PATH_X.id && now(model).isLoading) {
    met.clickedWhileAwaited += 1;
  }

  if (now(model).isBusy && now(model).leaveQuestion === null) {
    model.waiting = id;
  }

  // A row pressed while the way out still writes keeps the user in the project
  if (now(model).isBusy && now(model).leaveQuestion === null && !model.removed.has(id)) {
    if (model.isLeaving) {
      met.wayOutCalledOff += 1;
    }

    model.isLeaving = false;
  }

  model.session.select(id);
}

function createOne(model: Model) {
  model.trace.push('create');
  const isRun = isIdle(model);

  beginAsking(model);

  // The end of the last confirmed one may be told a few turns after the queue is free again
  if (!now(model).isBusy && now(model).leaveQuestion === null) {
    model.asked.isCreated = true;
  }

  const done = track(model, model.session.create(`Z${model.count}`));

  thenTheClick(model, isRun, done);
}

function renameOne(model: Model) {
  const id = someSchema(model);

  if (id === undefined) {
    return;
  }

  // The press on another place takes the focus from the name field and begins the write in the same task
  if (!model.isPressed && model.random() < 0.5) {
    pointer('pointerdown');
    model.isPressed = true;
  }

  model.trace.push(`rename ${id}${model.isPressed ? ' pressed' : ''}`);
  const isQueued = isInTurn(model);
  const isRun = !now(model).isBusy && model.behind === 0;

  beginAsking(model);
  const done = track(model, model.session.rename(id, `R${model.count}`));

  if (isQueued) {
    met.renamedBehindAnAction += 1;
    takeItsTurn(model, `the renaming of ${id}`, done);
  }

  thenTheClick(model, isRun, done);
}

function removeOne(model: Model) {
  const id = someSchema(model);

  if (id === undefined) {
    return;
  }

  model.trace.push(`remove ${id}`);
  removeSchema(model, id);
}

function editOne(model: Model) {
  const { session: current, isBusy, leaveQuestion } = now(model);
  // The sheet is inert while an operation runs or a question is open
  const isSheetInert = isBusy || leaveQuestion !== null;

  if (current === null || isSheetInert || model.leftCount > 0) {
    return;
  }

  const name = `E${model.count}`;

  model.trace.push(`edit ${name} in ${current.schemaId}`);
  const done = current.store.getState().dispatch({
    type: 'addNode',
    args: { id: `n_${name}`, type: 'service', name, position: { x: 0, y: 0 } },
  } as EditorCommand);

  if (done.ok) {
    model.edits.push({ name, of: current });
  }
}

function releasePointer(model: Model) {
  if (model.isPressed) {
    model.trace.push('release');
    model.isPressed = false;
    pointer('pointerup');
  }
}

/** Closes the notice, or asks to close the window: then answers how to see whether it was let go. */
function closeNoticeOrWindow(model: Model): (() => boolean) | null {
  if (model.random() < 0.5) {
    model.trace.push('close the notice');
    model.session.report(null);

    return null;
  }

  model.trace.push('window');
  const isAlone =
    isIdle(model) &&
    now(model).session === null &&
    model.parked.every((kept) => kept.what === 'first read');
  let isClosed = false;

  void track(model, model.session.unsavedWork.flush()).then(() => {
    isClosed = true;
  });

  if (!isAlone || model.parked.length === 0) {
    return null;
  }

  met.windowWhileRead += 1;

  return () => isClosed;
}

function passTime(model: Model) {
  model.trace.push('time');
  vi.advanceTimersByTime(1000);
}

function beginSomething(model: Model) {
  model.trace.push('begin');

  if (model.isLeaving && now(model).isBusy) {
    met.wayOutCalledOff += 1;
  }

  model.isLeaving = false;
  somethingBegun();
}

function leaveOrSave(model: Model) {
  const current = now(model).session;

  if (model.random() < 0.4) {
    model.trace.push('leave');
    beginAsking(model);
    model.waiting = null;

    if (now(model).leaveQuestion === null) {
      model.isLeaving = true;
    }

    model.session.leave();
  } else if (current !== null) {
    void track(model, current.persistence.save());
  }
}

/** The actions by the number drawn: a number met several times makes its action more frequent. */
const ACTIONS = [
  chooseSchema,
  chooseSchema,
  chooseSchema,
  createOne,
  renameOne,
  renameOne,
  removeOne,
  editOne,
  editOne,
  editOne,
  releasePointer,
  closeNoticeOrWindow,
  passTime,
  beginSomething,
  leaveOrSave,
];

const NOTICE_OR_WINDOW = ACTIONS.indexOf(closeNoticeOrWindow);

export async function takeAction(model: Model) {
  if (now(model).leaveQuestion !== null && model.random() < 0.6) {
    answerTheQuestion(model);

    return;
  }

  model.count += 1;
  const drawn = pick(model, ACTIONS.length);

  if (drawn !== NOTICE_OR_WINDOW) {
    ACTIONS[drawn]?.(model);

    return;
  }

  const isWindowClosed = closeNoticeOrWindow(model);

  if (isWindowClosed !== null) {
    await calm(8);
    check(model, isWindowClosed(), 'the window waits for the first read');
  }
}
