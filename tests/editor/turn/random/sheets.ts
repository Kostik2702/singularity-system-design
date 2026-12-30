// Choosing, confirming and answering about the schemas of a run.
import * as controller from '@/features/editor/screen/project-session';
import { startChosen } from './notices';
import { type Sim, pick, check, nameOf, listedIds, isBusyOrWaiting, dropOwed } from './sim';

function begin() {
  (controller as unknown as { somethingBegun(): void }).somethingBegun();
}

const MET_WHILE = {
  open: 'confirmedWhileOpening',
  delete: 'confirmedWhileDeleting',
  rename: 'confirmedWhileRenaming',
  create: 'confirmedWhileCreating',
} as const;

export function pressBegin(sim: Sim) {
  begin();

  if (sim.way?.to === 'projects') {
    sim.met.offByBegun += 1;
    sim.way = null;
  }
}

function noteRefused(sim: Sim, label: string, error: unknown) {
  sim.met.confirmedRefused += 1;
  sim.refused += 1;
  sim.isCalledOff = true;
  check(sim, error !== null, `${label} is lost without a word`);
  check(sim, sim.world.now().notice !== null, `${label} is refused and nothing is told`);

  if (sim.way !== null && sim.way.refused < sim.refused) {
    sim.met.stoppedByARefusal += 1;
  }
}

interface Confirmed {
  label: string;
  what: 'rename' | 'remove';
  id: string;
  to: string;
}

function noteRemoved(sim: Sim, id: string) {
  sim.model.delete(id);
  dropOwed(sim, id);

  if (sim.way?.to === id) {
    sim.way = null;
  }
}

function noteEnd(
  sim: Sim,
  { label, what, id, to }: Confirmed,
  result: { ok: boolean; error?: unknown },
) {
  sim.trace.push(`${label}: ${result.ok}`);
  check(sim, sim.waiting[0] === label, `${label} is not carried out in its turn`);
  sim.waiting.splice(sim.waiting.indexOf(label), 1);

  if (!result.ok) {
    noteRefused(sim, label, result.error);

    if (what === 'remove') {
      sim.goingAway.delete(id);
    } else if (!sim.model.has(id)) {
      sim.met.renamedDeleted += 1;
    }
  } else if (what === 'remove') {
    noteRemoved(sim, id);
  } else {
    check(sim, sim.model.has(id), `${label}: a deleted schema is renamed`);
    sim.model.set(id, to);
  }

  startChosen(sim);
}

function notePressedRemove(sim: Sim, label: string, id: string) {
  if (sim.goingAway.has(id)) {
    sim.met.deletedTwice += 1;
  }

  if (id === sim.world.now().session?.schemaId) {
    sim.met.deletedOpen += 1;
  }

  sim.goingAway.add(id);
  sim.takes.set(label, id);
}

export function confirm(sim: Sim, what: 'rename' | 'remove') {
  // A row that is gone from the list cannot be pressed
  const rows = listedIds(sim);

  if (rows.length === 0) {
    return;
  }

  const id = rows[pick(sim, rows.length)]!;

  pressBegin(sim);
  sim.count += 1;
  const label = `${what} ${sim.count} ${nameOf(sim, id)}`;

  sim.trace.push(label);

  if (sim.running !== null) {
    sim.met[MET_WHILE[sim.running]] += 1;
  }

  sim.waiting.push(label);

  if (sim.waiting.length > 1) {
    sim.met.twoOrMore += 1;
  }

  if (what === 'remove') {
    notePressedRemove(sim, label, id);
  }

  sim.running ??= what === 'remove' ? 'delete' : 'rename';
  const to = `N${sim.count}`;
  const { session } = sim.world;
  const done = what === 'rename' ? session.rename(id, to) : session.remove(id);

  void done.then((result) => noteEnd(sim, { label, what, id, to }, result));
}

function noteChosenWhileBusy(sim: Sim, id: string) {
  const { met, way } = sim;

  met.chosenWhileBusy += 1;

  if (id === sim.world.now().session?.schemaId) {
    met.choseTheOpen += 1;
  }

  if (sim.goingAway.has(id)) {
    met.choseAGoingOne += 1;
  }

  if (way !== null) {
    met.chosenTwice += 1;
  }

  if (way?.to === 'projects') {
    met.offByARow += 1;
  }

  if (way?.to === id && way.refused < sim.refused) {
    met.sameAfterARefusal += 1;
  }
}

function pickRow(sim: Sim, again: string | undefined) {
  const rows = listedIds(sim);

  if (rows.length === 0) {
    return null;
  }

  const id = again ?? rows[pick(sim, rows.length)]!;

  return rows.includes(id) ? id : null;
}

/** The row of a schema that is gone by now is passed over, and the choice before it stands. */
function keepChoice(sim: Sim, id: string, isBusy: boolean) {
  if (sim.model.has(id)) {
    const isStarted = sim.way?.to === id && sim.way.isStarted;

    sim.way = { to: id, refused: sim.refused, isQueued: isBusy, isStarted };
  }
}

export function choose(sim: Sim, again?: string) {
  const id = pickRow(sim, again);

  if (id === null) {
    return;
  }

  const isBusy = isBusyOrWaiting(sim);

  if (!isBusy && sim.world.now().session?.schemaId === id) {
    return;
  }

  sim.trace.push(`choose ${nameOf(sim, id)}`);

  if (isBusy) {
    noteChosenWhileBusy(sim, id);
  }

  keepChoice(sim, id, isBusy);
  // Chosen anew: from now on it is its own way, also when it is the open one
  sim.isCalledOff = false;

  if (!isBusy) {
    sim.startedTo = id;
  }

  sim.running ??= 'open';
  sim.world.session.select(id);
}

function noteAnswer(sim: Sim, what: 'save' | 'discard' | 'cancel') {
  if (what === 'cancel') {
    sim.met.cancelled += 1;
    sim.way = null;
    sim.isCalledOff = true;
  }

  if (what === 'discard') {
    sim.met.discarded += 1;
    sim.isGiven = true;
  }

  if (what === 'save') {
    sim.met.savedByAnswer += 1;

    if (sim.random() < 0.5) {
      sim.isXRefused = false;
    }
  }
}

export function answer(sim: Sim) {
  if (sim.world.now().leaveQuestion === null) {
    return;
  }

  const what = (['save', 'discard', 'cancel'] as const)[pick(sim, 3)]!;

  sim.trace.push(what);

  if (sim.world.now().isBusy) {
    sim.met.answeredInTheQueue += 1;
  }

  noteAnswer(sim, what);

  if (what !== 'cancel') {
    startChosen(sim);
  }

  sim.world.session.answerLeave(what);
}
