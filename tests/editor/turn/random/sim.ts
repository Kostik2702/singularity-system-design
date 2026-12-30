// The state of one random run of turns over a slow or refusing disk.
import type { Four } from '@tests/editor/turn/support';

export function nobody() {
  return {
    confirmedWhileOpening: 0,
    confirmedWhileDeleting: 0,
    confirmedWhileRenaming: 0,
    confirmedWhileCreating: 0,
    twoOrMore: 0,
    deletedTwice: 0,
    deletedOpen: 0,
    renamedDeleted: 0,
    confirmedRefused: 0,
    chosenWhileBusy: 0,
    chosenTwice: 0,
    choseTheOpen: 0,
    choseAGoingOne: 0,
    chosenAfterARefusal: 0,
    sameAfterARefusal: 0,
    stoppedByARefusal: 0,
    readRefused: 0,
    offByBegun: 0,
    offByARow: 0,
    opened: 0,
    left: 0,
    asked: 0,
    askedInTheQueue: 0,
    answeredInTheQueue: 0,
    discarded: 0,
    savedByAnswer: 0,
    cancelled: 0,
    edited: 0,
    contractsEdited: 0,
    autosaveOff: 0,
    xRefused: 0,
    windowClosed: 0,
    signOn: 0,
    signOffAfterACancel: 0,
    signKeptByADeletion: 0,
    signOnAgain: 0,
    createdInTheQueue: 0,
  };
}

export type Met = ReturnType<typeof nobody>;

interface Way {
  to: string;
  /** The refused names and deletions at the moment of the choice. */
  refused: number;
  isQueued: boolean;
  /** Nothing confirmed was left before it: it runs, and what is confirmed now comes after it. */
  isStarted?: boolean;
}

type Running = 'open' | 'delete' | 'rename' | 'create';

export interface Owed {
  of: string;
  name: string;
  hasContract: boolean;
}

export interface Sim {
  seed: number;
  met: Met;
  world: Four;
  random: () => number;
  trace: string[];
  isXRefused: boolean;
  parked: (() => void)[];
  isChaos: boolean;
  reading: string | null;
  problems: string[];
  model: Map<string, string>;
  fileOf: Map<string, string>;
  /** Confirmed and not ended yet, in the order of the presses. */
  waiting: string[];
  goingAway: Set<string>;
  /** The schema each confirmed deletion is of. */
  takes: Map<string, string>;
  refused: number;
  way: Way | null;
  created: string | null;
  running: Running | null;
  hasLeft: boolean;
  /** The schema whose opening runs: the same one chosen again is this very opening. */
  startedTo: string | null;
  /** The guard of the window cancels a question of the way out, now or when it comes. */
  closings: number;
  /** The changes each schema still owes: on its sheet or on the disk. */
  owed: Owed[];
  /** Something called the choice off, and nothing was on its way since. */
  isCalledOff: boolean;
  /** "Don't save" was the last word about the open schema. */
  isGiven: boolean;
  count: number;
}

export function pick(sim: Sim, total: number) {
  return Math.floor(sim.random() * total);
}

export function say(sim: Sim, what: string) {
  return `seed ${sim.seed}: ${what}\n${sim.trace.join(' | ')}`;
}

export function check(sim: Sim, isHolding: boolean, what: string) {
  if (!isHolding) {
    sim.problems.push(say(sim, what));
  }
}

export function nameOf(sim: Sim, id: string | null | undefined) {
  return id === 'projects' ? id : (sim.model.get(id ?? '') ?? id ?? 'nothing');
}

export function listedIds(sim: Sim) {
  return sim.world.now().project.manifest.schemas.map((listedEntry) => listedEntry.id);
}

export function isBusyOrWaiting(sim: Sim) {
  return sim.world.now().isBusy || sim.waiting.length > 0;
}

export function dropOwed(sim: Sim, id: string | null | undefined) {
  for (let i = sim.owed.length - 1; i >= 0; i -= 1) {
    if (sim.owed[i]!.of === id) {
      sim.owed.splice(i, 1);
    }
  }
}
