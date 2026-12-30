// The rules about the notices, the sign and the opened schema as the session reports them.
import type { Four } from '@tests/editor/turn/support';
import { type Sim, check, nameOf, listedIds, isBusyOrWaiting, dropOwed } from './sim';

interface SignReasons {
  isChosen: boolean;
  isRemoval: boolean;
}

function checkSignStands(sim: Sim, { isChosen, isRemoval }: SignReasons) {
  const isSwitching = sim.world.now().isSwitching ?? false;

  sim.met.signOn += 1;

  if (sim.isCalledOff && isRemoval) {
    sim.met.signKeptByADeletion += 1;
  }

  if (isChosen && sim.refused > 0) {
    sim.met.signOnAgain += 1;
  }

  const told = isChosen ? `${nameOf(sim, sim.way!.to)} is chosen` : 'the open one is to be deleted';

  check(sim, isSwitching, `${told}, no sign`);
}

function isAnotherChosen(sim: Sim, open: string | undefined) {
  const { way } = sim;

  if (way === null || way.to === 'projects') {
    return false;
  }

  return way.refused === sim.refused && way.to !== open;
}

/**
 * The sign "a schema is on its way" stands while a schema is, and from a failure or "Cancel" on it stands only then.
 * Looked at when nothing moves: every call of the disk under way is parked. Not under a question: what is chosen then
 * is decided by the answer.
 */
export function signRule(sim: Sim) {
  const now = sim.world.now();

  if (sim.hasLeft || now.leaveQuestion !== null) {
    return;
  }

  const open = now.session?.schemaId;
  const isChosen = isAnotherChosen(sim, open);
  const isRemoval = open !== undefined && sim.waiting.some((line) => sim.takes.get(line) === open);

  if (isChosen || isRemoval) {
    checkSignStands(sim, { isChosen, isRemoval });
  } else if (sim.isCalledOff && now.isBusy) {
    sim.met.signOffAfterACancel += 1;
    check(sim, !(now.isSwitching ?? false), 'nothing is on its way, and the sign stands');
  }
}

export function startChosen(sim: Sim) {
  if (sim.way === null || sim.waiting.length > 0) {
    return;
  }

  sim.way.isStarted = true;
  sim.startedTo = sim.way.to;
}

/** A second deletion of what is gone does nothing, and is told a few turns later. */
function owedFirst(sim: Sim) {
  return sim.waiting.filter((line) => !sim.takes.has(line) || sim.model.has(sim.takes.get(line)!))
    .length;
}

function noteGone(sim: Sim, to: string) {
  const { way } = sim;

  if (way === null || way.to !== to) {
    return;
  }

  check(
    sim,
    way.refused === sim.refused,
    `the way out to ${nameOf(sim, to)}, chosen before a refusal, goes after it`,
  );

  if (way.isQueued && !way.isStarted && sim.startedTo !== to) {
    check(sim, owedFirst(sim) <= 1, `the way out to ${nameOf(sim, to)} does not go last`);
  }

  if (way.refused > 0) {
    sim.met.chosenAfterARefusal += 1;
  }

  sim.way = null;
}

function noteQuestion(sim: Sim) {
  sim.met.asked += 1;

  if (isBusyOrWaiting(sim)) {
    sim.met.askedInTheQueue += 1;
  }

  sim.trace.push('QUESTION');

  if (sim.closings > 0) {
    sim.way = null;
  }
}

function isReadOfTheChosen(sim: Sim) {
  const file = sim.way === null ? undefined : sim.fileOf.get(sim.way.to);

  return file !== undefined && (sim.reading?.endsWith(file) ?? false);
}

function noteNotOpened(sim: Sim, name: string) {
  sim.trace.push(`NOT OPENED ${name}`);
  sim.met.readRefused += 1;
  // A schema deleted here is passed over without a word
  check(sim, [...sim.model.values()].includes(name), 'told of a schema that is gone');

  if (isReadOfTheChosen(sim)) {
    sim.way = null;
    sim.isCalledOff = true;
  }
}

export type Now = ReturnType<Four['now']>;

function noteNotice(sim: Sim, now: Now, last: Now) {
  if (now.notice === last.notice) {
    return;
  }

  if (now.notice?.kind === 'load') {
    noteNotOpened(sim, now.notice.name);
  }

  // "Save" that did not go through leaves the schema open, and says so
  if (now.notice?.kind === 'unsaved') {
    sim.way = null;
    sim.isCalledOff = true;
  }
}

function noteOpened(sim: Sim, now: Now, last: Now) {
  const id = now.session?.schemaId ?? null;

  sim.trace.push(`OPEN ${nameOf(sim, id)}`);

  queueMicrotask(() => {
    if (sim.startedTo === id) {
      sim.startedTo = null;
    }
  });

  sim.isCalledOff = false;
  sim.met.opened += 1;

  if (sim.isGiven) {
    dropOwed(sim, last.session?.schemaId);
  }

  sim.isGiven = false;

  if (id !== null) {
    noteArrival(sim, id, last.session?.schemaId);
  }

  startChosen(sim);
}

function noteArrival(sim: Sim, id: string, from: string | undefined) {
  check(sim, listedIds(sim).includes(id), `${nameOf(sim, id)} is opened and is not in the list`);

  // The neighbour of a deleted one is nobody's choice, even when it is the chosen one
  if (from === undefined || sim.takes.get(sim.waiting[0] ?? '') !== from) {
    noteGone(sim, id);
  }
}

export function noteChange(sim: Sim, now: Now, last: Now) {
  if (now.leaveQuestion !== null && last.leaveQuestion === null) {
    noteQuestion(sim);
  }

  noteNotice(sim, now, last);

  if (last.isBusy && !now.isBusy) {
    startChosen(sim);
  }

  if (now.session !== last.session) {
    noteOpened(sim, now, last);
  }
}

export function noteLeft(sim: Sim) {
  sim.trace.push('LEFT');
  sim.met.left += 1;
  check(sim, !sim.hasLeft, 'left twice');
  sim.hasLeft = true;
  check(sim, sim.way?.to === 'projects', 'left, and that is not the latest choice');
  check(sim, owedFirst(sim) <= 1, 'left before what was confirmed');

  if (sim.isGiven) {
    dropOwed(sim, sim.world.now().session?.schemaId);
  }

  noteGone(sim, 'projects');
}
