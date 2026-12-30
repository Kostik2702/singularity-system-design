// Random runs of all the user can do while the first schema X is read; any read or write may be kept or refused.
// Only the user or the first opening of X changes the open schema, no edit is lost unasked, the wait never returns,
// a deleted schema never opens, X is read once by itself and once per ordinary opening, and everything ends.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type {
  SchemaOperationResult,
  Session,
} from '@/common/types/features/editor/project-session';
import { createProjectSession, somethingBegun } from '@/features/editor/screen/project-session';
import { createSchema, deleteSchema, openProject } from '@/storage/projects';
import { putProject } from '@tests/editor/reopen/support';
import {
  DIR,
  LateDisk,
  CONTRACTS_PATH_X,
  CONTRACTS_PATH_Y,
  calm,
  folder,
  ok,
  refused,
} from './support';

const RUNS = 2000;
const STEPS = 22;

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** How often the runs met what they are for: a run that never met it would prove nothing. */
const met = {
  openedByItself: 0,
  openedAfterAnAction: 0,
  readOverAnotherSchema: 0,
  readOverAnEdit: 0,
  readInAnAction: 0,
  readUnderTheQuestion: 0,
  readUnderThePointer: 0,
  failedAlone: 0,
  failedOverAnother: 0,
  deletedWhileAwaited: 0,
  clickedWhileAwaited: 0,
  readAgain: 0,
  leftWhileRead: 0,
  discarded: 0,
  autosaveOff: 0,
  strictMode: 0,
  clickWaited: 0,
  windowWhileRead: 0,
  deletedBehindAnAction: 0,
  renamedBehindAnAction: 0,
  wayOutCalledOff: 0,
  left: 0,
};

/** Met about once in 2000 runs: the two runs at the end of the file are kept so that the set meets them. */
const rare = { clickedADeleted: 0, deletedUnderTheQuestionBehind: 0 };

beforeAll(async () => {
  // the lazy parts are loaded beforehand, so a run takes the same course every time
  await import('@/features/editor/screen/session-contracts');
  await import('@/storage/projects/contracts');
});
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function pointer(type: 'pointerdown' | 'pointerup') {
  document.dispatchEvent(new Event(type, { bubbles: true }));

  if (type === 'pointerup') {
    vi.advanceTimersByTime(1);
  }
}

interface Kept {
  what: string;
  end: (well: boolean) => void;
}

/** The disk of the model: the texts of the schemas are read at once, the answers and the writes may be kept. */
class ModelDisk extends LateDisk {
  keep: ((what: string) => Promise<void> | void) | null = null;
  override async readText(path: string): Promise<string> {
    const text = await super.readText(path);

    if (/\/schemas\/[^/]*(?<!\.contracts)\.json$/.test(path)) {
      await this.keep?.(`read ${path}`);
    }

    return text;
  }
}

type ModelSession = ReturnType<typeof createProjectSession>;

type Snapshot = ReturnType<ModelSession['getSnapshot']>;

/** What the user has asked for since nothing was under way. */
interface Asked {
  chosen: Set<string>;
  isCreated: boolean;
  removed: Set<string>;
}

interface Edit {
  name: string;
  of: Session;
}

/** One run: what the model keeps beside the session it drives. */
interface Model {
  seed: number;
  random: () => number;
  trace: string[];
  disk: ModelDisk;
  files: ReturnType<typeof folder>;
  session: ModelSession;
  parked: Kept[];
  // StrictMode calls `start` twice: two reads of X that nobody asked for
  isStrict: boolean;
  starts: number;
  xRead: { left: number; isWell: boolean; isFailed: boolean };
  isChaos: boolean;
  settings: { autosave: boolean };
  leftCount: number;
  /** "To the projects" is the latest choice, and nothing was begun after it. */
  isLeaving: boolean;
  asked: Asked;
  known: Set<string>;
  edits: Edit[];
  discarded: Set<Session>;
  removed: Set<string>;
  openedOnce: Set<Session>;
  previous: Snapshot;
  hasEverOpened: boolean;
  /** Ordinary openings of X, and ordinary reads of it that failed. */
  xByUser: number;
  xFailedForUser: number;
  /** The click on a row while a creation or a rename runs: it is carried out when that one is done. */
  waiting: string | null;
  problems: string[];
  pending: Set<Promise<unknown>>;
  isPressed: boolean;
  count: number;
  // A renaming or a deletion confirmed while any action, or what was confirmed behind it, runs is carried out in its
  // turn, whether or not the question about the open schema stands.
  behind: number;
  deletions: Map<string, number>;
}

function pick(model: Model, total: number) {
  return Math.floor(model.random() * total);
}

function say(model: Model, what: string) {
  return `seed ${model.seed}: ${what}\n${model.trace.join(' | ')}`;
}

function check(model: Model, isHeld: boolean, what: string) {
  if (!isHeld) {
    model.problems.push(say(model, what));
  }
}

function now(model: Model): Snapshot {
  return model.session.getSnapshot();
}

async function putModelProject(disk: ModelDisk, size: number) {
  await putProject(disk.inner, DIR);

  if (size === 1) {
    ok(
      await deleteSchema(
        { adapter: disk.inner, project: ok(await openProject(disk.inner, DIR)) },
        CONTRACTS_PATH_Y.id,
      ),
    );
  }

  if (size === 3) {
    ok(
      await createSchema(
        { adapter: disk.inner, project: ok(await openProject(disk.inner, DIR)) },
        'W',
      ),
    );
  }
}

function handleLeft(model: Model) {
  model.leftCount += 1;
  met.left += 1;
  check(
    model,
    model.isLeaving,
    'left, though something was begun or chosen after "to the projects"',
  );
}

async function createModel(seed: number): Promise<Model> {
  const random = mulberry32(seed);
  const disk = new ModelDisk();
  const size = 1 + Math.floor(random() * 3);

  await putModelProject(disk, size);
  const files = folder(disk.inner, DIR);
  const initial = ok(await openProject(disk, DIR));
  const isStrict = random() < 0.25;
  const starts = isStrict ? 2 : 1;
  const settings = { autosave: random() < 0.5 };
  const session = createProjectSession({
    storage: disk,
    initial,
    isAutosaveOn: () => settings.autosave,
    onLeave: () => handleLeft(model),
  });
  const model: Model = {
    seed,
    random,
    trace: [],
    disk,
    files,
    session,
    parked: [],
    isStrict,
    starts,
    xRead: { left: starts, isWell: false, isFailed: false },
    isChaos: true,
    settings,
    leftCount: 0,
    isLeaving: false,
    asked: { chosen: new Set(), isCreated: false, removed: new Set() },
    known: new Set(initial.manifest.schemas.map((listedEntry) => listedEntry.id)),
    edits: [],
    discarded: new Set(),
    removed: new Set(),
    openedOnce: new Set(),
    previous: session.getSnapshot(),
    hasEverOpened: false,
    xByUser: 0,
    xFailedForUser: 0,
    waiting: null,
    problems: [],
    pending: new Set(),
    isPressed: false,
    count: 0,
    behind: 0,
    deletions: new Map(),
  };

  return model;
}

function park(model: Model, what: string) {
  return new Promise<void>((resolve, reject) => {
    model.trace.push(`keep ${what}`);
    model.parked.push({ what, end: (isWell) => (isWell ? resolve() : reject(refused())) });
  });
}

function keepRead(model: Model, what: string) {
  // the first read of X is always kept: where it ends is what the runs vary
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

function disturbDisk(model: Model) {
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
    // only the first read reports without an action of the user
    check(model, state.session === null, 'the failed read of X is told over an open schema');
    check(model, before.notice === null, 'the failed read of X took away the notice of an action');
    check(model, model.xRead.isFailed, 'a failure is told although X was read');
  }

  // no name of a schema in these runs is an id: an id here is a schema no longer in the list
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

function handleSnapshot(model: Model) {
  const state = now(model);
  const before = model.previous;

  model.previous = state;
  check(model, before.isLoading || !state.isLoading, 'the wait came back');

  // the question about the open schema stays in front of the user, the click goes
  if (state.leaveQuestion !== null) {
    model.waiting = null;
  }

  checkLoadNotice(model, state, before);

  if (state.session !== before.session) {
    noteOpened(model, state, before);
  }
}

function track<Value>(model: Model, promise: Promise<Value>): Promise<Value> {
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

  // gone by the time its turn comes: passed over, the open schema stays
  if (model.removed.has(id)) {
    rare.clickedADeleted += 1;

    return;
  }

  met.clickWaited += 1;
  check(model, isClickCarried(model, id), `the click on ${id} during the action was lost`);
}

function thenTheClick(model: Model, isRunning: boolean, done: Promise<{ ok: boolean }>) {
  if (!isRunning) {
    return;
  }

  model.waiting = null;
  void done.then(({ ok: isDone }) => handleClickTurn(model, isDone));
}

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
  // a second yes about a schema that is deleted already is passed over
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
    return void track(model, model.session.remove(id));
  }

  if (id === CONTRACTS_PATH_X.id && now(model).isLoading) {
    met.deletedWhileAwaited += 1;
  }

  model.asked.removed.add(id);
  const done = track(model, model.session.remove(id));

  if (isQueued) {
    noteQueuedDeletion(model, id, done);
  }

  // two deletions of one schema may wait: the refusal of the first leaves the second asked for
  model.deletions.set(id, (model.deletions.get(id) ?? 0) + 1);
  void done.then((result) => handleDeleted(model, id, result));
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

function letGo(model: Model, at: number, isWell: boolean) {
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

function answerTheQuestion(model: Model) {
  const answer = (['save', 'discard', 'cancel'] as const)[pick(model, 3)]!;

  model.trace.push(answer);

  if (answer === 'discard') {
    met.discarded += 1;
    // when the way out does not happen after all, the schema stays open and must still show its edits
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

  // a row pressed while the way out still writes keeps the user in the project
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

  // the end of the last confirmed one may be told a few turns after the queue is free again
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

  // the press on another place takes the focus from the name field and begins the write in the same task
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
  // the sheet is inert while an operation runs or a question is open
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

async function takeAction(model: Model) {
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

function startSession(model: Model) {
  if (!model.settings.autosave) {
    met.autosaveOff += 1;
  }

  model.session.start();

  if (model.isStrict) {
    met.strictMode += 1;
    model.session.dispose();
    model.session.start();
  }
}

function endFirstRead(model: Model, isDue: boolean) {
  const at = model.parked.findIndex((kept) => kept.what === 'first read');
  const isUnderQuestion = now(model).leaveQuestion !== null && model.random() < 0.5;

  if (at >= 0 && (isDue || isUnderQuestion)) {
    letGo(model, at, model.random() < 0.75);
  }
}

function releaseSome(model: Model) {
  const others = model.parked
    .map((kept, i) => [kept.what, i] as const)
    .filter(([what]) => what !== 'first read');

  if (others.length > 0 && model.random() < 0.5) {
    letGo(model, others[pick(model, others.length)]![1], model.random() < 0.85);
  }
}

/** Nothing is kept or refused any more: everything begun is brought to its end. */
async function settle(model: Model) {
  if (model.isPressed) {
    pointer('pointerup');
  }

  for (let i = 0; i < 30; i += 1) {
    while (model.parked.length > 0) {
      letGo(model, pick(model, model.parked.length), model.random() < 0.85);
    }

    if (now(model).leaveQuestion !== null) {
      model.session.answerLeave('cancel');
    }

    await calm(8);

    if (model.parked.length === 0 && model.pending.size === 0 && !now(model).isBusy) {
      break;
    }
  }

  await calm(20);
}

function expectAllEnded(model: Model) {
  const { pending, parked, problems } = model;
  const { isBusy, isLoading } = now(model);

  expect(problems[0], problems[0]).toBeUndefined();
  expect(
    { pending: pending.size, busy: isBusy, loading: isLoading, parked: parked.length },
    say(model, 'something never ended'),
  ).toEqual({ pending: 0, busy: false, loading: false, parked: 0 });
}

function expectDeletedGone(model: Model) {
  // a deletion that was carried out stays carried out
  const listedDeleted = now(model).project.manifest.schemas.filter((listedEntry) =>
    model.removed.has(listedEntry.id),
  );

  expect(listedDeleted, say(model, 'a deleted schema is still in the list')).toEqual([]);
}

function expectFirstSchemaRead(model: Model) {
  // X that was read opens when nothing else ever did and it is still in the list
  const isNeverOpened = !model.hasEverOpened && model.leftCount === 0;

  if (isNeverOpened && !model.removed.has(CONTRACTS_PATH_X.id)) {
    expect(model.xRead.isFailed, say(model, 'X was read and nothing is open')).toBe(true);
  }

  // X is read by itself once; more only for an opening of it asked by the user, well or not
  const reads = model.disk.readsOf('/x.json');

  if (reads > model.starts) {
    met.readAgain += 1;
  }

  expect(reads, say(model, 'the reads of X')).toBe(
    model.starts + model.xByUser + model.xFailedForUser,
  );
}

/** Every edit is in the window, or on the disk, or was given up. */
async function expectEditsKept(model: Model) {
  const current = now(model).session;

  if (model.leftCount > 0) {
    model.session.dispose();
  }

  await calm(20);

  for (const { name, of } of model.edits) {
    if (model.removed.has(of.schemaId)) {
      continue;
    }

    if (of === current) {
      const isShown = of.store.getState().schema.nodes.some((node) => node.name === name);

      expect(isShown, say(model, `the edit ${name} is gone from the open ${of.schemaId}`)).toBe(
        true,
      );

      if (model.leftCount === 0) {
        continue;
      }
    }

    const entry = now(model).project.manifest.schemas.find(
      (listedEntry) => listedEntry.id === of.schemaId,
    );
    const savedNodes = entry === undefined ? [] : await model.files.nodes(entry.file);
    const isKept = savedNodes.includes(name) || model.discarded.has(of);

    expect(isKept, say(model, `the edit ${name} of ${of.schemaId} is gone`)).toBe(true);
  }
}

async function run(seed: number): Promise<void> {
  const model = await createModel(seed);

  disturbDisk(model);
  model.session.subscribe(() => handleSnapshot(model));
  startSession(model);
  await calm(4);
  expect(model.xRead.left, say(model, 'X is being read')).toBe(0);
  const xEndsAt = pick(model, STEPS + 4);

  for (let step = 0; step < STEPS && model.leftCount === 0; step += 1) {
    endFirstRead(model, step >= xEndsAt);
    await takeAction(model);

    // now and then nothing has a chance to run between two actions
    if (model.random() < 0.7) {
      await calm(1 + pick(model, 5));
    }

    releaseSome(model);
  }

  // at once: a turn later the last release would still meet the refusals
  model.isChaos = false;
  await settle(model);
  expectAllEnded(model);
  expectDeletedGone(model);
  expectFirstSchemaRead(model);
  await expectEditsKept(model);
  expect(model.leftCount, say(model, 'left more than once')).toBeLessThanOrEqual(1);
}

it(`${RUNS} random runs`, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) {
    await run(seed);
  }

  // the runs met what they are for, many times each
  for (const [what, times] of Object.entries(met)) {
    expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(RUNS / 100);
  }
}, 240_000);

// two runs outside the set above, where a rule is met that its seeds hardly ever meet
for (const { seed, what } of [
  { seed: 501_244, what: 'clickedADeleted' },
  { seed: 900_943, what: 'deletedUnderTheQuestionBehind' },
] as const) {
  it(`the run ${seed}, kept for what it meets: ${what}`, async () => {
    const before = rare[what];

    await run(seed);

    expect(rare[what], what).toBeGreaterThan(before);
  });
}
