// Random runs over a slow or refusing disk: each confirmed action runs once, in order, or its failure is told; the
// latest way out goes last; no change is lost unasked; the sign goes with what called it off. RUNS=2000 runs long.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as controller from '@/features/editor/screen/project-session';
import { StorageError } from '@/storage/errors';
import { contractsFileOf } from '@/storage/projects';
import { calm, four } from './support';

const RUNS = Number(process.env.RUNS ?? 600);
const STEPS = 16;

function begin() {
  (controller as unknown as { somethingBegun(): void }).somethingBegun();
}

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function nobody() {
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

type Met = ReturnType<typeof nobody>;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

interface Way {
  to: string;
  /** The refused names and deletions at the moment of the choice. */
  refused: number;
  isQueued: boolean;
  /** Nothing confirmed was left before it: it runs, and what is confirmed now comes after it. */
  isStarted?: boolean;
}

type World = Awaited<ReturnType<typeof four>>;

type Running = 'open' | 'delete' | 'rename' | 'create';

interface Owed {
  of: string;
  name: string;
  hasContract: boolean;
}

interface Sim {
  seed: number;
  met: Met;
  world: World;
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

const MET_WHILE = {
  open: 'confirmedWhileOpening',
  delete: 'confirmedWhileDeleting',
  rename: 'confirmedWhileRenaming',
  create: 'confirmedWhileCreating',
} as const;

function pick(sim: Sim, total: number) {
  return Math.floor(sim.random() * total);
}

function say(sim: Sim, what: string) {
  return `seed ${sim.seed}: ${what}\n${sim.trace.join(' | ')}`;
}

function check(sim: Sim, isHolding: boolean, what: string) {
  if (!isHolding) {
    sim.problems.push(say(sim, what));
  }
}

function nameOf(sim: Sim, id: string | null | undefined) {
  return id === 'projects' ? id : (sim.model.get(id ?? '') ?? id ?? 'nothing');
}

function listedIds(sim: Sim) {
  return sim.world.now().project.manifest.schemas.map((listedEntry) => listedEntry.id);
}

function isBusyOrWaiting(sim: Sim) {
  return sim.world.now().isBusy || sim.waiting.length > 0;
}

function dropOwed(sim: Sim, id: string | null | undefined) {
  for (let i = sim.owed.length - 1; i >= 0; i -= 1) {
    if (sim.owed[i]!.of === id) {
      sim.owed.splice(i, 1);
    }
  }
}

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
function signRule(sim: Sim) {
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

function startChosen(sim: Sim) {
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
  // a schema deleted here is passed over without a word
  check(sim, [...sim.model.values()].includes(name), 'told of a schema that is gone');

  if (isReadOfTheChosen(sim)) {
    sim.way = null;
    sim.isCalledOff = true;
  }
}

type Now = ReturnType<World['now']>;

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

  // the neighbour of a deleted one is nobody's choice, even when it is the chosen one
  if (from === undefined || sim.takes.get(sim.waiting[0] ?? '') !== from) {
    noteGone(sim, id);
  }
}

function noteChange(sim: Sim, now: Now, last: Now) {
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

function noteLeft(sim: Sim) {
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

function refuse(path: string): never {
  throw new StorageError('io', 'refused', { path });
}

/** The refusals the disk makes while the run is on. */
function refuseAtRandom(sim: Sim, op: string, path: string) {
  if (op === 'writeText' && path.endsWith('project.json') && sim.random() < 0.1) {
    sim.trace.push('refuse project.json');
    refuse(path);
  }

  if (op === 'readText' && /schemas\/[^/.]+\.json$/.test(path) && sim.random() < 0.06) {
    sim.trace.push(`refuse the read of ${path}`);
    sim.reading = path;
    refuse(path);
  }
}

/** The disk under the run. It is handed over as it is: one more `await` around it would change every run. */
async function slowDisk(sim: Sim, stage: string, { op, path }: { op: string; path: string }) {
  if (stage !== 'call') {
    return;
  }

  if (sim.isChaos && sim.random() < 0.5) {
    await new Promise<void>((go) => sim.parked.push(go));
  }

  if (op === 'writeText' && sim.isXRefused && path.endsWith('/x.json')) {
    sim.met.xRefused += 1;
    refuse(path);
  }

  if (sim.isChaos) {
    refuseAtRandom(sim, op, path);
  }
}

function listedBy(world: World, key: 'name' | 'file') {
  return new Map(
    world
      .now()
      .project.manifest.schemas.map((listedEntry) => [listedEntry.id, listedEntry[key]] as const),
  );
}

async function startSim(seed: number, met: Met): Promise<Sim> {
  const random = mulberry32(seed);
  const autosave = random() < 0.6;

  if (!autosave) {
    met.autosaveOff += 1;
  }

  const world = await four({ autosave });
  const isXRefused = autosave && random() < 0.35;

  return {
    seed,
    met,
    world,
    random,
    trace: [`autosave ${autosave}, X refused ${isXRefused}`],
    isXRefused,
    parked: [],
    isChaos: true,
    reading: null,
    problems: [],
    model: listedBy(world, 'name'),
    fileOf: listedBy(world, 'file'),
    waiting: [],
    goingAway: new Set(),
    takes: new Map(),
    refused: 0,
    way: null,
    created: null,
    running: null,
    hasLeft: false,
    startedTo: null,
    closings: 0,
    owed: [],
    isCalledOff: false,
    isGiven: false,
    count: 0,
  };
}

function watch(sim: Sim) {
  const { world } = sim;

  world.disk.before = (op, path, stage) => slowDisk(sim, stage, { op, path });
  let before = world.now();

  world.session.subscribe(() => {
    const now = world.now();
    const last = before;

    before = now;
    noteChange(sim, now, last);
  });
  world.onLeave.mockImplementation(() => noteLeft(sim));
}

function pressBegin(sim: Sim) {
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

function confirm(sim: Sim, what: 'rename' | 'remove') {
  // a row that is gone from the list cannot be pressed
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

function choose(sim: Sim, again?: string) {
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
  // chosen anew: from now on it is its own way, also when it is the open one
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

function answer(sim: Sim) {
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

type OpenSheet = NonNullable<Now['session']>;

function releaseAll(sim: Sim) {
  while (sim.parked.length > 0) {
    sim.parked.shift()!();
  }
}

async function enterContracts(sim: Sim, open: OpenSheet) {
  const entered = Promise.resolve(open.contracts.enter()).catch(() => undefined);
  let isReady = false;

  void entered.then(() => {
    isReady = true;
  });

  for (let i = 0; i < 20 && !isReady; i += 1) {
    releaseAll(sim);
    await calm(8);
  }
}

function isStillOpen(sim: Sim, open: OpenSheet) {
  const now = sim.world.now();

  return now.session === open && !now.isBusy && open.store.getState().contracts.kind === 'ready';
}

async function addContract(sim: Sim, open: OpenSheet) {
  const id = open.schemaId;
  const { count } = sim;

  await enterContracts(sim, open);

  if (!isStillOpen(sim, open)) {
    return;
  }

  const done = open.store.getState().dispatch({
    type: 'addContract',
    edgeId: 'e_1',
    contract: { id: `C${count}`, form: 'http', method: 'GET', path: `/${count}` },
  } as never);

  if (!done.ok) {
    return;
  }

  sim.met.contractsEdited += 1;
  sim.owed.push({ of: id, name: `C${count}`, hasContract: true });
  sim.trace.push(`contract C${count} in ${nameOf(sim, id)}`);
}

/** Not `async`: whoever awaits it waits exactly as long as for the work under it. */
function edit(sim: Sim): Promise<void> {
  const now = sim.world.now();
  const open = now.session;

  // the sheet takes nothing while something runs or is asked
  if (open === null || now.isBusy || now.leaveQuestion !== null) {
    return Promise.resolve();
  }

  sim.count += 1;
  sim.isGiven = false;
  const id = open.schemaId;
  const isBoth = (id === sim.world.x || id === sim.world.y) && sim.random() < 0.5;

  if (isBoth) {
    return addContract(sim, open);
  }

  sim.world.edit(`M${sim.count}`);
  sim.met.edited += 1;
  sim.owed.push({ of: id, name: `M${sim.count}`, hasContract: false });
  sim.trace.push(`edit M${sim.count} in ${nameOf(sim, id)}`);

  return Promise.resolve();
}

async function expectFilesListed(sim: Sim, when: string) {
  const { schemas } = await sim.world.files.manifest();

  for (const { id, file } of schemas) {
    sim.fileOf.set(id, file);
    const text = JSON.parse(await sim.world.disk.inner.readText(`/projects/p/${file}`)) as {
      id: string;
    };

    expect(text.id, say(sim, `${when}: the file of ${nameOf(sim, id)}`)).toBe(id);
  }
}

async function expectChangeKept(sim: Sim, when: string, { of, name: what, hasContract }: Owed) {
  const open = sim.hasLeft ? null : sim.world.now().session;
  const file = sim.fileOf.get(of)!;
  const text = await sim.world.disk.inner
    .readText(`/projects/p/${hasContract ? contractsFileOf(file) : file}`)
    .catch(() => '');
  const state = open?.schemaId === of ? open.store.getState() : null;
  const shown = JSON.stringify(hasContract ? state?.contracts : state?.schema) ?? '';

  expect(
    text.includes(`"${what}"`) || shown.includes(`"${what}"`),
    say(sim, `${when}: ${what} of ${nameOf(sim, of)} is gone without a word`),
  ).toBe(true);
}

/** The list, the files and what the user has done are one thing. */
async function onDisk(sim: Sim, when: string) {
  await expectFilesListed(sim, when);

  for (const owed of sim.owed) {
    await expectChangeKept(sim, when, owed);
  }
}

function isFree(sim: Sim) {
  return (
    !sim.world.now().isBusy && sim.waiting.length === 0 && sim.world.now().leaveQuestion === null
  );
}

async function rest(sim: Sim) {
  sim.running = null;
  sim.startedTo = null;
  await calm(8);

  if (isFree(sim) && sim.parked.length === 0) {
    await onDisk(sim, 'at rest');
  }
}

/** At rest the disk is read; in every other run the sign is looked at too. */
async function lookAround(sim: Sim) {
  if (isFree(sim)) {
    await rest(sim);
  }

  // not at every step: the wait lets the steps under way go on to their next call
  if (!sim.hasLeft && sim.seed % 2 === 0) {
    await calm(30);
    signRule(sim);
  }
}

function pressLeave(sim: Sim) {
  sim.trace.push('leave');
  const isBusy = isBusyOrWaiting(sim);

  if (isBusy && sim.way !== null) {
    sim.met.chosenTwice += 1;
  }

  sim.way = { to: 'projects', refused: sim.refused, isQueued: isBusy };
  sim.running ??= 'open';
  sim.world.session.leave();
}

function noteCreated(sim: Sim, made: string) {
  const stop = sim.world.session.subscribe(() => {
    const entry = sim.world
      .now()
      .project.manifest.schemas.find((listedEntry) => listedEntry.name === made);

    if (entry === undefined || sim.model.has(entry.id)) {
      return;
    }

    stop();
    sim.created = entry.id;
    sim.model.set(entry.id, made);
    sim.fileOf.set(entry.id, entry.file);
  });
}

function pressCreate(sim: Sim) {
  const isBusy = isBusyOrWaiting(sim);

  sim.count += 1;
  const label = `create ${sim.count}`;

  sim.trace.push(label);

  if (isBusy) {
    sim.met.createdInTheQueue += 1;
  } else if (sim.world.now().leaveQuestion === null) {
    sim.running = 'create';
    sim.way = null;
  }

  void sim.world.session.create(`Z${sim.count}`).then((result) => {
    sim.trace.push(`${label}: ${result.ok}`);

    if (isBusy) {
      check(sim, !result.ok && result.error === null, 'a creation runs in the queue');
    } else if (!result.ok && result.error !== null) {
      sim.refused += 1;
    }
  });
  noteCreated(sim, `Z${sim.count}`);
}

function closeTheWindow(sim: Sim) {
  sim.trace.push('close the window');
  sim.met.windowClosed += 1;
  const already = [...sim.waiting];

  sim.closings += 1;

  if (sim.world.now().leaveQuestion !== null) {
    sim.way = null;
  }

  void sim.world.session.unsavedWork.flush().then(() => {
    sim.closings -= 1;
    check(
      sim,
      already.filter((line) => sim.waiting.includes(line)).length <= 1,
      'the window does not wait for what is confirmed',
    );
  });
}

/**
 * The action of the number 12 and below; `99` is the answer to the question that stands over everything else.
 * A promise only for what has to be waited for: a needless `await` between two steps would change every run.
 */
function takeAction(sim: Sim, act: number): Promise<void> | undefined {
  if (act === 99) {
    if (sim.random() < 0.5) {
      answer(sim);
    }
  } else if (act < 3) {
    confirm(sim, 'rename');
  } else if (act < 5) {
    confirm(sim, 'remove');
  } else if (act < 8) {
    choose(sim);
  } else if (act === 8) {
    pressLeave(sim);
  } else {
    return takeRareAction(sim, act);
  }
}

function takeRareAction(sim: Sim, act: number) {
  if (act === 9 || act === 10) {
    return edit(sim);
  }

  if (act === 11) {
    sim.trace.push('begin');
    pressBegin(sim);

    if (sim.random() < 0.3) {
      pressCreate(sim);
    }
  } else if (sim.random() < 0.4) {
    closeTheWindow(sim);
  }
}

/** What did not go because of a refusal is asked for again. */
function isAskedAgain(sim: Sim, act: number) {
  const { way } = sim;

  if (act === 99 || way === null) {
    return false;
  }

  return way.refused < sim.refused && way.to !== 'projects' && sim.random() < 0.4;
}

function releaseSome(sim: Sim) {
  while (sim.parked.length > 0 && sim.random() < 0.5) {
    sim.parked.splice(pick(sim, sim.parked.length), 1)[0]!();
  }
}

/** The question is over everything else. */
function nextAct(sim: Sim) {
  return sim.world.now().leaveQuestion === null ? pick(sim, 13) : 99;
}

function isLookedAt(sim: Sim) {
  return isFree(sim) || sim.seed % 2 === 0;
}

/** The steps of a run. Every `await` here is a wait of its own: see `takeAction`. */
async function takeSteps(sim: Sim) {
  for (let step = 0; step < STEPS && !sim.hasLeft; step += 1) {
    if (isLookedAt(sim)) {
      await lookAround(sim);
    }

    if (sim.hasLeft) {
      break;
    }

    const act = nextAct(sim);

    // sometimes asking again is the last word
    if (isAskedAgain(sim, act)) {
      choose(sim, sim.way!.to);

      if (sim.random() < 0.4) {
        break;
      }

      continue;
    }

    const pending = takeAction(sim, act);

    if (pending !== undefined) {
      await pending;
    }

    if (sim.random() < 0.6) {
      await calm(1 + pick(sim, 5));
    }

    releaseSome(sim);
  }

  // at once: a turn later the last release would still meet the refusals
  sim.isChaos = false;
}

/** The disk answers again, and everything begun is brought to its end. */
async function settleRun(sim: Sim) {
  for (let i = 0; i < 80; i += 1) {
    releaseAll(sim);
    await calm(12);

    if (sim.hasLeft) {
      break;
    }

    if (sim.world.now().leaveQuestion !== null) {
      answer(sim);
    } else if (isFree(sim)) {
      break;
    }
  }

  await calm();
}

function expectLatestChoiceDone(sim: Sim) {
  const last = sim.way;

  if (last === null || last.refused !== sim.refused) {
    return;
  }

  if (last.to === 'projects') {
    expect(sim.hasLeft, say(sim, 'has not left')).toBe(true);
  } else {
    expect(nameOf(sim, sim.world.open()), say(sim, 'the latest choice is not open')).toBe(
      nameOf(sim, last.to),
    );
  }
}

function expectStillSheet(sim: Sim) {
  const { world, created } = sim;

  if (sim.hasLeft) {
    return;
  }

  expect(world.now().isSwitching ?? false, say(sim, 'a schema is on its way for ever')).toBe(false);

  if (world.open() !== null) {
    expect(sim.model.has(world.open()!), say(sim, 'a deleted one is open')).toBe(true);
  }

  if (created !== null) {
    expect(typeof created).toBe('string');
  }
}

async function expectEnd(sim: Sim) {
  const { problems, waiting, world } = sim;

  expect(problems[0], problems[0]).toBeUndefined();
  expect([waiting, sim.hasLeft || !world.now().isBusy], say(sim, 'something never ended')).toEqual([
    [],
    true,
  ]);
  await onDisk(sim, 'at the end');
  expect((await world.onDisk()).sort(), say(sim, 'the disk')).toEqual(
    [...sim.model.values()].sort(),
  );
  expectLatestChoiceDone(sim);
  expectStillSheet(sim);
}

async function run(seed: number, met: Met): Promise<void> {
  const sim = await startSim(seed, met);

  watch(sim);

  if (sim.random() < 0.6) {
    await edit(sim);
  }

  if (sim.random() < 0.3) {
    await edit(sim);
  }

  await takeSteps(sim);
  await settleRun(sim);
  await expectEnd(sim);
}

/** How often each thing was met: every one of them more than once. */
function expectAllMet(met: Met) {
  for (const [what, times] of Object.entries(met)) {
    expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(0);
  }
}

describe('random runs (SSD-949)', () => {
  it.each([949, 924, 446, 959])('seed %i', { timeout: 900_000 }, async (first) => {
    const met = nobody();
    const bad: string[] = [];

    for (let i = 0; i < RUNS; i += 1) {
      try {
        await run(first * 100_000 + i, met);
      } catch (error) {
        bad.push(String((error as Error).message));
      }
    }

    if (process.env.TELL) {
      console.log(bad.length, JSON.stringify(met));
    }

    expect(bad.length, bad.slice(0, Number(process.env.TELL ?? 1)).join('\n\n')).toBe(0);

    expectAllMet(met);
  });
});
