// The reads of the disk and the notices they bring, checked against the model.
import type { Session } from '@/common/types/features/editor/session/project-session';
import { DIR, CONTRACTS_PATH_X, refused } from '@tests/editor/first-load/support';
import { met, rare, type Snapshot, type Model, check, now } from './screen-model';

function park(model: Model, what: string) {
  return new Promise<void>((resolve, reject) => {
    model.trace.push(`keep ${what}`);
    model.parked.push({ what, end: (isWell) => (isWell ? resolve() : reject(refused())) });
  });
}

function keepRead(model: Model, what: string) {
  // The first read of X is always kept: where it ends is what the runs vary
  if (what.endsWith('/x.json') && model.xRead.left > 0) {
    model.xRead.left -= 1;

    return park(model, 'first read');
  }

  const isAgain = what.endsWith('/x.json');

  if (isAgain) {
    check(model, !now(model).isLoading, 'X is read again while it is awaited');
  }

  if (!model.isChaos) {
    return;
  }

  if (model.random() < 0.35) {
    return park(model, what);
  }

  if (model.random() < 0.1) {
    if (isAgain) {
      model.xFailedForUser += 1;
    }

    throw refused();
  }
}

export function disturbDisk(model: Model) {
  model.disk.keep = (what) => keepRead(model, what);

  model.disk.before = (op, path, stage) => {
    if (!model.isChaos || op !== 'writeText' || stage !== 'call') {
      return;
    }

    if (model.random() < 0.3) {
      return park(model, `write ${path}`);
    }

    if (model.random() < 0.08) {
      throw refused();
    }
  };
}

function checkLoadNotice(model: Model, state: Snapshot, before: Snapshot) {
  const { notice } = state;

  if (notice?.kind !== 'load' || notice === before.notice) {
    return;
  }

  if (!state.isBusy) {
    // Only the first read reports without an action of the user
    check(model, state.session === null, 'the failed read of X is told over an open schema');
    check(model, before.notice === null, 'the failed read of X took away the notice of an action');
    check(model, model.xRead.isFailed, 'a failure is told although X was read');
  }

  // No name of a schema in these runs is an id: an id here is a schema no longer in the list
  check(model, !model.known.has(notice.name), 'a deleted schema is reported as failed to open');
}

function checkOpenedByItself(model: Model, before: Snapshot, id: string | null) {
  const isFirstOpening = before.session === null && !model.hasEverOpened;

  check(
    model,
    isFirstOpening && id === CONTRACTS_PATH_X.id && model.xRead.isWell,
    `${id} was opened without an action of the user over ${before.session?.schemaId ?? null}`,
  );
  met.openedByItself += 1;

  if (before.notice !== null) {
    met.openedAfterAnAction += 1;
  }
}

function isAskedFor(model: Model, before: Snapshot, id: string | null) {
  const isReplaced = [...model.asked.removed].some(
    (gone) =>
      gone === before.session?.schemaId ||
      (before.session === null && gone === CONTRACTS_PATH_X.id),
  );

  if (id === null) {
    return isReplaced;
  }

  const isNewOne = model.asked.isCreated && !model.known.has(id);

  return model.asked.chosen.has(id) || isNewOne || isReplaced;
}

function checkOpenedByUser(model: Model, before: Snapshot, id: string | null) {
  check(model, isAskedFor(model, before, id), `${id} was opened, which the user has not asked for`);

  if (id === CONTRACTS_PATH_X.id) {
    model.xByUser += 1;
  }
}

function checkOpenedSession(model: Model, state: Snapshot) {
  const { session } = state;

  if (session === null) {
    return;
  }

  const isListed = state.project.manifest.schemas.some(
    (listedEntry) => listedEntry.id === session.schemaId,
  );

  check(model, isListed && !model.removed.has(session.schemaId), 'a deleted schema was opened');
  check(model, !model.openedOnce.has(session), 'the same session was opened again');
  model.openedOnce.add(session);
}

function noteOpened(model: Model, state: Snapshot, before: Snapshot) {
  const id = state.session?.schemaId ?? null;

  model.trace.push(`OPEN ${id}${state.isBusy ? ' busy' : ''}`);
  checkOpenedSession(model, state);

  if (state.isBusy) {
    checkOpenedByUser(model, before, id);
  } else {
    checkOpenedByItself(model, before, id);
  }

  if (id !== null) {
    model.hasEverOpened = true;
    model.known.add(id);
  }
}

export function handleSnapshot(model: Model) {
  const state = now(model);
  const before = model.previous;

  model.previous = state;
  check(model, before.isLoading || !state.isLoading, 'the wait came back');

  // The question about the open schema stays in front of the user, the click goes
  if (state.leaveQuestion !== null) {
    model.waiting = null;
  }

  checkLoadNotice(model, state, before);

  if (state.session !== before.session) {
    noteOpened(model, state, before);
  }
}

export function track<Value>(model: Model, promise: Promise<Value>): Promise<Value> {
  model.pending.add(promise);

  function done() {
    model.pending.delete(promise);
  }

  promise.then(done, done);

  return promise;
}

function isClickCarried(model: Model, id: string) {
  const { isBusy, session, isLoading, leaveQuestion, notice } = now(model);
  const isAnswered = isBusy || leaveQuestion !== null || notice?.kind === 'load';
  const isAwaited = isLoading && id === CONTRACTS_PATH_X.id;

  return isAnswered || isAwaited || session?.schemaId === id;
}

function handleClickTurn(model: Model, isDone: boolean) {
  const id = model.waiting;

  model.waiting = null;

  if (!isDone || id === null) {
    return;
  }

  // Gone by the time its turn comes: passed over, the open schema stays
  if (model.removed.has(id)) {
    rare.clickedADeleted += 1;

    return;
  }

  met.clickWaited += 1;
  check(model, isClickCarried(model, id), `the click on ${id} during the action was lost`);
}

export function thenTheClick(model: Model, isRunning: boolean, done: Promise<{ ok: boolean }>) {
  if (!isRunning) {
    return;
  }

  model.waiting = null;
  void done.then(({ ok: isDone }) => handleClickTurn(model, isDone));
}

function countWhereReadEnded(model: Model, state: Snapshot) {
  if (state.isBusy) {
    met.readInAnAction += 1;
  }

  if (state.leaveQuestion !== null) {
    met.readUnderTheQuestion += 1;
  }

  if (model.isPressed) {
    met.readUnderThePointer += 1;
  }

  if (model.leftCount > 0) {
    met.leftWhileRead += 1;
  }
}

function countReadOverOpen(open: Session, isWell: boolean) {
  if (!isWell) {
    met.failedOverAnother += 1;

    return;
  }

  met.readOverAnotherSchema += 1;

  if (open.persistence.hasUnsavedChanges()) {
    met.readOverAnEdit += 1;
  }
}

function countWhatReadMet(state: Snapshot, isWell: boolean) {
  if (state.session !== null) {
    countReadOverOpen(state.session, isWell);
  }

  if (state.isLoading && !state.isBusy && !isWell) {
    met.failedAlone += 1;
  }
}

export function letGo(model: Model, at: number, isWell: boolean) {
  const [kept] = model.parked.splice(at, 1);
  const state = now(model);

  model.trace.push(`${isWell ? 'let' : 'refuse'} ${kept!.what}`);

  if (kept!.what === 'first read') {
    model.xRead[isWell ? 'isWell' : 'isFailed'] = true;
    countWhereReadEnded(model, state);
    countWhatReadMet(state, isWell);
  } else if (!isWell && kept!.what === `read ${DIR}/${CONTRACTS_PATH_X.file}`) {
    model.xFailedForUser += 1;
  }

  kept!.end(isWell);
}
