// SSD-905 (tester): random runs of what the user confirms, begins and chooses from a creation to the end of the queue
// behind it, over a disk where any call may stop or be refused. What must hold comes from FR-1…FR-5, FR-9, G-14, G-26,
// G-32 and G-34: everything confirmed is carried out once, in the order of the presses, or its failure is told; the new
// schema is not opened over what is begun or confirmed; the latest way out goes last. SSD-949, FR-4: one chosen before a
// failure does not go, one chosen after it does.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { A, calm, createWorld } from './support';
import { mountMouse } from './sheet-press';

const RUNS = 1500;
const STEPS = 14;

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** How often the runs met what they are for. */
const met = {
  confirmedInCreation: 0,
  confirmedInQueue: 0,
  twoOrMore: 0,
  deletedTwice: 0,
  deletedOpen: 0,
  creationFailed: 0,
  confirmedFailed: 0,
  heldToTheEnd: 0,
  openedNew: 0,
  left: 0,
  chosen: 0,
  wayOutCancelled: 0,
  chosenAfterAFailure: 0,
  sameAfterARefusal: 0,
  wentAfterAFailure: 0,
  createdInQueue: 0,
  windowClosed: 0,
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function run(seed: number): Promise<void> {
  const random = mulberry32(seed);
  const pick = (total: number) => Math.floor(random() * total);
  const trace: string[] = [];
  const say = (what: string) => `seed ${seed}: ${what}\n${trace.join(' | ')}`;
  const world = await createWorld();
  const idX = world.now().session!.schemaId;
  const parked: (() => void)[] = [];
  let chaos = true;

  world.disk.before = async (op, path, stage) => {
    if (!chaos || stage !== 'call') {
      return;
    }

    if (random() < 0.45) {
      await new Promise<void>((go) => parked.push(go));
    }

    if (op === 'writeText' && random() < 0.04) {
      trace.push(`refuse ${path}`);

      throw new StorageError('io', 'refused', { path });
    }
  };

  /** The names of the project as the successful actions make them. */
  const model = new Map(
    world.now().project.manifest.schemas.map((entry) => [entry.id, entry.name] as const),
  );
  const waiting: string[] = [];
  const holds: (() => void)[] = [];
  const problems: string[] = [];
  const check = (holds: boolean, what: string) => {
    if (!holds) {
      problems.push(say(what));
    }
  };

  /** The last of the queue may be told a few turns after it is done; that it was done is seen at the end. */
  const toldLate = () => waiting.filter((label) => !again.has(label)).length <= 1;
  /** Second deletions of one schema: nothing is done for them. */
  const again = new Set<string>();
  /** The failures told so far, and how many of them there were when the way out was chosen. */
  let failures = 0;
  let chosenAt = 0;
  const failed = () => failures > 0;
  const stopped = () => failures > chosenAt;
  let told = world.now().notice;
  let wayOut: string | null = null;
  const chooses = (way: string) => {
    wayOut = way;
    chosenAt = failures;

    if (failures > 0) {
      met.chosenAfterAFailure += 1;
    }
  };

  let creation: 'runs' | 'ok' | 'failed' = 'runs';
  let zed: string | null = null;
  let before = world.now().session;

  world.session.subscribe(() => {
    const { session, project, notice } = world.now();

    if (notice !== told && ['create', 'rename', 'delete'].includes(notice?.kind ?? '')) {
      failures += 1;
    }

    told = notice;
    zed ??= project.manifest.schemas.find((entry) => entry.name === 'Zulu')?.id ?? null;

    if (session === before) {
      return;
    }

    const from = before?.schemaId;

    before = session;
    trace.push(`OPEN ${world.nameOf(session?.schemaId)}`);
    const byDeletion = deletedOf(from);

    if (session?.schemaId === zed && !byDeletion && wayOut !== zed) {
      met.openedNew += 1;
      check(holds.length === 0, 'the new schema is opened over what is begun');
      check(waiting.length === 0, 'the new schema is opened over what is confirmed');
    } else if (!byDeletion) {
      check(session?.schemaId === wayOut, 'a schema nobody has chosen is opened');
      check(toldLate(), 'the way out does not go last');
      check(!stopped(), 'the way out goes after a failure that came later than the choice');

      if (failed()) {
        met.wentAfterAFailure += 1;
      }

      met.chosen += 1;
    }
  });
  const asked = new Set<string>();
  const deletedOf = (id?: string) => id !== undefined && asked.has(id);

  world.onLeave.mockImplementation(() => {
    trace.push('LEFT');
    check(wayOut === 'projects', 'left, though something else was chosen later');
    check(toldLate(), 'left before what was confirmed');
    check(!stopped(), 'left after a failure that came later than the choice');

    if (failed()) {
      met.wentAfterAFailure += 1;
    }

    met.left += 1;
  });

  let count = 0;
  const confirm = (what: 'rename' | 'remove') => {
    const ids = [idX, A.id, world.entryB.id, ...(zed === null ? [] : [zed])];
    const id = ids[pick(ids.length)]!;

    count += 1;
    const label = `${what} ${count} ${world.nameOf(id) ?? 'gone'}`;

    trace.push(label);
    met[creation === 'runs' ? 'confirmedInCreation' : 'confirmedInQueue'] += 1;
    waiting.push(label);

    if (waiting.length > 1) {
      met.twoOrMore += 1;
    }

    if (what === 'remove') {
      if (asked.has(id)) {
        met.deletedTwice += 1;
        again.add(label);
      }

      asked.add(id);

      if (id === idX) {
        met.deletedOpen += 1;
      }
    }

    const name = `N${count}`;

    void (what === 'rename' ? world.session.rename(id, name) : world.session.remove(id)).then(
      (result) => {
        trace.push(`${label}: ${result.ok}`);
        check(waiting[0] === label, `${label} is not carried out in its turn`);
        waiting.splice(waiting.indexOf(label), 1);

        if (!result.ok) {
          met.confirmedFailed += 1;
          check(result.error !== null, `${label} is lost without a word`);
          check(world.now().notice !== null, `${label} failed and nothing is told`);
        } else if (what === 'remove') {
          model.delete(id);
        } else {
          check(model.has(id), `${label}: a deleted schema is renamed`);
          model.set(id, name);
        }
      },
    );
  };

  void world.session.create('Zulu').then((result) => {
    creation = result.ok ? 'ok' : 'failed';
    trace.push(`created: ${result.ok}`);

    if (result.ok) {
      model.set(zed!, model.get(zed!) ?? 'Zulu');
    } else {
      met.creationFailed += 1;
    }

    if (holds.length > 0) {
      met.heldToTheEnd += 1;
    }
  });
  const free = () => creation !== 'runs' && waiting.length === 0;

  for (let step = 0; step < STEPS && !free(); step += 1) {
    switch (pick(9)) {
      case 0:
      case 1:
        confirm('rename');
        break;
      case 2:
        confirm('remove');
        break;
      case 3:
        trace.push('begin');
        holds.push(world.session.holdOpen!());
        break;
      case 4:
        trace.push('end');
        holds.shift()?.();
        break;
      case 5: {
        const row = [idX, A.id, world.entryB.id][pick(3)]!;
        // what did not open because of a failure is mostly clicked again
        const same: boolean = stopped() && wayOut !== null && wayOut !== 'projects' && step % 3 > 0;
        const id: string = same ? wayOut! : row;

        trace.push(`choose ${world.nameOf(id) ?? 'gone'}`);

        // a schema that is to be deleted by then is another story
        if (asked.has(id)) {
          break;
        }

        if (wayOut === id && stopped()) {
          met.sameAfterARefusal += 1;
        }

        chooses(id);
        world.session.select(id);
        break;
      }

      case 6:
        if (random() < 0.4) {
          trace.push('leave');
          chooses('projects');
          world.session.leave();
        }

        break;
      case 7:
        trace.push('create');
        met.createdInQueue += 1;
        void world.session.create('More').then((result) => {
          check(!result.ok && result.error === null, 'a second creation runs in the queue');
        });
        break;
      default: {
        trace.push('close the window');
        met.windowClosed += 1;
        const already = [...waiting];
        const begun = creation === 'runs';

        void world.session.unsavedWork.flush().then(() => {
          const over = zed !== null || world.now().notice?.kind === 'create' || creation !== 'runs';

          check(!begun || over, 'the window does not wait for the creation');
          // the last one may be told a few turns later
          check(
            already.filter((line) => waiting.includes(line)).length <= 1,
            'the window does not wait for the queue',
          );
        });
      }
    }

    if (random() < 0.6) {
      await calm(1 + pick(4));
    }

    while (parked.length > 0 && random() < 0.5) {
      parked.splice(pick(parked.length), 1)[0]!();
    }
  }

  chaos = false;

  for (let i = 0; i < 60; i += 1) {
    while (parked.length > 0) {
      parked.shift()!();
    }

    await calm(10);

    if (free() && !world.now().isBusy) {
      break;
    }
  }

  await calm();
  expect(problems[0], problems[0]).toBeUndefined();
  expect([waiting, world.now().isBusy, creation === 'runs'], say('something never ended')).toEqual([
    [],
    false,
    false,
  ]);
  expect(world.names(), say('the list')).toEqual([...model.values()]);
  expect(await world.onDisk(), say('the disk')).toEqual([...model.values()]);
  const now = world.now().session?.schemaId ?? null;

  if (wayOut !== null && stopped()) {
    met.wayOutCancelled += 1;
  }

  if (
    wayOut !== null &&
    wayOut !== 'projects' &&
    !stopped() &&
    model.has(wayOut) &&
    !asked.has(idX)
  ) {
    expect(now, say('the chosen schema is not open')).toBe(wayOut);
  }

  if (wayOut === 'projects' && !stopped()) {
    expect(world.onLeave, say('has not left')).toHaveBeenCalledTimes(1);
  }

  // a way out that went over the notice takes it off, as any click does
  if (stopped() || (failed() && wayOut === null)) {
    expect(world.now().notice, say('a failure is not on the screen')).not.toBeNull();
  }

  if (now !== null) {
    expect(model.has(now), say('a deleted schema is open')).toBe(true);
  }
}

it(`${RUNS} random runs`, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) {
    await run(seed);
  }

  // a failure, the end of its choice and the same choice again rarely fit in one queue: turn/random.test.ts has more
  for (const [what, times] of Object.entries(met)) {
    expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(
      what === 'sameAfterARefusal' ? 0 : RUNS / 100,
    );
  }
}, 240_000);

/** How often the runs with unsaved changes met what they are for. */
const kept = {
  closedEarly: 0,
  editedInCreation: 0,
  refused: 0,
  writing: 0,
  asked: 0,
  discarded: 0,
  creationFailed: 0,
  leftX: 0,
  windowClosed: 0,
};

/**
 * G-40: X has unsaved changes, autosave is off or cannot write. Whatever is begun, let go of, confirmed and chosen,
 * every change is on the screen or on the disk, or the user has answered "Don't save" to the question about it.
 */
async function runUnsaved(seed: number): Promise<void> {
  const random = mulberry32(seed);
  const pick = (total: number) => Math.floor(random() * total);
  const trace: string[] = [];
  const say = (what: string) => `seed ${seed}: ${what}\n${trace.join(' | ')}`;
  const autosave = random() < 0.35;
  const world = await createWorld({ autosave });
  const idX = world.now().session!.schemaId;
  const refuses = autosave && random() < 0.7;
  const refusesNew = random() < 0.15;

  trace.push(`autosave ${autosave}, X refused ${refuses}, Z refused ${refusesNew}`);
  const parked: (() => void)[] = [];
  let chaos = true;

  world.disk.before = async (op, path, stage) => {
    if (stage !== 'call') {
      return;
    }

    if (chaos && random() < 0.5) {
      await new Promise<void>((go) => parked.push(go));
    }

    if (op !== 'writeText') {
      return;
    }

    if (
      (refuses && path.endsWith('schemas/x.json')) ||
      (refusesNew && path.endsWith('zulu.json'))
    ) {
      throw new StorageError('io', 'refused', { path });
    }
  };

  /** The names of the nodes the user has put into X and has not given up. */
  let owed: string[] = [];
  let given = 0;
  /** "Don't save" was the last word about these changes. */
  let allowed = false;
  let left = false;
  const add = () => {
    given += 1;
    world.addNode(`M${given}`);

    if (world.now().session!.schemaId !== idX) {
      return;
    }

    owed.push(`M${given}`);
    allowed = false;
    trace.push(`edit M${given}`);
  };

  let before = world.now().session;

  world.session.subscribe(() => {
    const { session } = world.now();

    if (session === before) {
      return;
    }

    trace.push(`OPEN ${world.nameOf(session?.schemaId)}`);

    if (before?.schemaId === idX) {
      kept.leftX += 1;

      if (allowed) {
        owed = [];
      }
    }

    before = session;
  });
  world.onLeave.mockImplementation(() => {
    trace.push('LEFT');
    left = true;

    if (allowed) {
      owed = [];
    }
  });
  const answer = () => {
    if (world.now().leaveQuestion === null) {
      return;
    }

    kept.asked += 1;
    const what = (['save', 'discard', 'cancel'] as const)[pick(3)]!;

    trace.push(what);

    if (what === 'discard') {
      kept.discarded += 1;
      allowed = world.now().session?.schemaId === idX;
    }

    world.session.answerLeave(what);
  };

  /** On the screen or on the disk, or given up by the answer. */
  const nothingLost = async (when: string) => {
    const { session } = world.now();
    const file = (await world.files.json('schemas/x.json')) as { nodes: { name: string }[] };
    const onScreen =
      session?.schemaId === idX && !left
        ? Object.values(session.store.getState().schema.nodes).map((node) => node.name)
        : [];
    const there = [...file.nodes.map((node) => node.name), ...onScreen];

    expect(
      owed.filter((name) => !there.includes(name)),
      say(`${when}: changes of X are gone without a word`),
    ).toEqual([]);
  };

  const settle = async () => {
    chaos = false;

    for (let i = 0; i < 60; i += 1) {
      while (parked.length > 0) {
        parked.shift()!();
      }

      await calm(12);

      if (!world.now().isBusy) {
        break;
      }
    }

    await calm();
  };

  const mouse = (type: 'mousedown' | 'mouseup') =>
    document.dispatchEvent(
      new MouseEvent(type, { bubbles: true, buttons: type === 'mousedown' ? 1 : 0 }),
    );

  if (random() < 0.85) {
    add();
  }

  if (random() < 0.25) {
    trace.push('Ctrl+S');
    kept.writing += 1;
    void world.session.unsavedWork.save();
    await calm(1 + pick(6));

    if (random() < 0.7) {
      add();
    }
  }

  const pressed = random() < 0.7;

  if (pressed) {
    mouse('mousedown');
  }

  trace.push(pressed ? '"+" and a press' : '"+" and Enter');
  let creation: 'runs' | 'ok' | 'failed' = 'runs';

  void world.session.create('Zulu').then((result) => {
    creation = result.ok ? 'ok' : 'failed';
    trace.push(`created: ${result.ok}`);

    if (refusesNew && !result.ok) {
      kept.creationFailed += 1;
    }

    if (world.now().session?.schemaId !== idX) {
      return;
    }

    // "Don't save" was about this creation; the next way out of X has to ask again
    allowed = false;

    if (
      result.ok &&
      holds.length === 0 &&
      begun &&
      world.now().session!.persistence.hasUnsavedChanges()
    ) {
      kept.closedEarly += 1;
    }
  });
  let held = pressed;
  const holds: (() => void)[] = [];
  let begun = false;
  const others = [A.id, world.entryB.id];

  for (let step = 0; step < STEPS && creation === 'runs' && !left; step += 1) {
    switch (pick(10)) {
      case 0:
      case 1:
      case 2:
        trace.push('begin');
        begun = true;
        holds.push(world.session.holdOpen!());
        break;
      case 3:
      case 4:
        trace.push('end');
        holds.shift()?.();
        break;
      case 5:
        if (world.now().isBusy && world.now().isUnlocked && world.now().session?.schemaId === idX) {
          kept.editedInCreation += 1;
          add();
        }

        break;
      case 6:
        trace.push('rename Y');
        void world.session.rename(A.id, `N${step}`);
        break;
      case 7: {
        const way = pick(4);

        if (way > 2) {
          break;
        }

        trace.push(way < 2 ? 'choose' : 'leave');

        if (way < 2) {
          world.session.select(others[way]!);
        } else {
          world.session.leave();
        }

        break;
      }

      case 8:
        if (random() < 0.3) {
          trace.push('close the window, "Cancel"');
          kept.windowClosed += 1;
          world.session.unsavedWork.holdDrafts?.();
          void world.session.unsavedWork
            .flush()
            .then(() => world.session.unsavedWork.releaseDrafts?.());
        }

        break;
      default:
        answer();
    }

    if (held && random() < 0.4) {
      trace.push('release');
      held = false;
      mouse('mouseup');
      await new Promise((done) => setTimeout(done, 0));
    }

    await calm(1 + pick(5));

    while (parked.length > 0 && random() < 0.5) {
      parked.splice(pick(parked.length), 1)[0]!();
    }
  }

  if (held) {
    mouse('mouseup');
  }

  await new Promise((done) => setTimeout(done, 1));
  await settle();
  answer();
  await settle();

  if (world.now().session?.persistence.lastError) {
    kept.refused += 1;
  }

  await nothingLost('after the creation');
  // then the ways out of what is open
  const zed = world.now().project.manifest.schemas.find((entry) => entry.name === 'Zulu')?.id;

  for (const way of [zed, others[pick(2)], idX, 'projects']) {
    if (way === undefined || left) {
      continue;
    }

    trace.push(`then ${world.nameOf(way) ?? way}`);

    if (way === 'projects') {
      world.session.leave();
    } else {
      world.session.select(way);
    }

    await settle();
    answer();
    await settle();
    await nothingLost(`the way out, ${world.nameOf(way) ?? way}`);
  }

  expect(world.now().isBusy, say('something never ended')).toBe(false);
}

it(`${RUNS} random runs with unsaved changes`, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) {
    await runUnsaved(seed);
  }

  for (const [what, times] of Object.entries(kept)) {
    expect(times, `${what}: ${JSON.stringify(kept)}`).toBeGreaterThan(RUNS / 100);
  }
}, 240_000);

/** How often the runs with a gesture on the sheet met what they are for (SSD-952). */
const drawn = {
  wayOutInHand: 0,
  secondWay: 0,
  toProjects: 0,
  backToOpen: 0,
  savedInHand: 0,
  discardedInHand: 0,
  cancelled: 0,
  askedAfterRelease: 0,
  renamedInHand: 0,
  editedInHand: 0,
  writeInHand: 0,
  writingAtRelease: 0,
  secondButton: 0,
  releaseLost: 0,
  beside: 0,
  refused: 0,
  diskWaits: 0,
  autosaveOn: 0,
  autosaveOff: 0,
  arrived: 0,
};

/**
 * SSD-952: a button is pressed on the sheet of X, then ways out are chosen, questions answered, and at the release the
 * gesture puts its change into X. While the button is held X stays open and takes the change; the change is on the
 * screen or on the disk, or given up by "Don't save"; nothing is written unasked with autosave off; the last way out
 * is reached. A button held beside the sheet keeps nobody. A write may be started by a key during the wait: it is
 * waited for, so a question never stands over a write under way, nor over a schema with nothing unsaved.
 */
async function runDrawn(seed: number): Promise<void> {
  const random = mulberry32(seed);
  const pick = (total: number) => Math.floor(random() * total);
  const trace: string[] = [];
  const say = (what: string) => `seed ${seed}: ${what}\n${trace.join(' | ')}`;
  const autosave = random() < 0.5;
  const refuses = random() < 0.2;
  const world = await createWorld({ autosave });
  const idX = world.now().session!.schemaId;
  const mouse = mountMouse();

  trace.push(`autosave ${autosave}, X refused ${refuses}`);
  drawn[autosave ? 'autosaveOn' : 'autosaveOff'] += 1;
  const parked: (() => void)[] = [];
  let chaos = true;
  let refused = false;

  world.disk.before = async (op, path, stage) => {
    if (stage !== 'call') {
      return;
    }

    if (chaos && random() < 0.4) {
      drawn.diskWaits += 1;
      await new Promise<void>((go) => parked.push(go));
    }

    if (op !== 'writeText' || !path.endsWith('schemas/x.json')) {
      return;
    }

    if (!refuses && !(chaos && random() < 0.05)) {
      return;
    }

    refused = true;
    drawn.refused += 1;

    throw new StorageError('io', 'refused', { path });
  };

  let owed: string[] = [];
  let given = 0;
  let left = false;
  /** "Don't save" was the last word about the changes of X. */
  let givenUp = false;
  let saves = false;
  /** The way out chosen last; null when "Cancel" has called it off. */
  let goal: string | null = null;
  const inX = () => !left && world.now().session?.schemaId === idX;
  const live = () => inX() && (!world.now().isBusy || world.now().isUnlocked === true);
  const add = (what: string) => {
    given += 1;
    const name = `M${given}`;

    trace.push(`${what} ${name}`);
    expect(live(), say(`the sheet of X does not take the ${what}`)).toBe(true);
    world.addNode(name);
    owed.push(name);
  };

  const beside = random() < 0.1;
  let inHand = false;
  const problems: string[] = [];
  let before = world.now().session;
  let asked = false;

  world.session.subscribe(() => {
    const { session, leaveQuestion } = world.now();

    if (leaveQuestion !== null && !asked) {
      trace.push('ASKED');
      const { persistence } = session!;

      if (persistence.underWay() !== null) {
        problems.push(say('asked over a write under way'));
      }

      if (!persistence.hasUnsavedChanges()) {
        problems.push(say('asked about nothing'));
      }
    }

    asked = leaveQuestion !== null;

    if (session === before) {
      return;
    }

    trace.push(`OPEN ${world.nameOf(session?.schemaId)}`);
    expect(inHand, say('X is replaced under the hand')).toBe(false);

    if (before?.schemaId === idX && givenUp) {
      owed = [];
    }

    before = session;
  });
  world.onLeave.mockImplementation(() => {
    trace.push('LEFT');
    expect(inHand, say('the project is left under the hand')).toBe(false);
    left = true;

    if (givenUp) {
      owed = [];
    }
  });
  const answer = () => {
    if (world.now().leaveQuestion === null) {
      return;
    }

    const what = (['save', 'discard', 'cancel'] as const)[pick(3)]!;

    trace.push(what);

    if (inHand && what === 'save') {
      drawn.savedInHand += 1;
    }

    if (inHand && what === 'discard') {
      drawn.discardedInHand += 1;
    }

    if (!inHand) {
      drawn.askedAfterRelease += 1;
    }

    if (what === 'cancel') {
      drawn.cancelled += 1;
      goal = null;
    }

    if (what === 'save') {
      saves = true;
    }

    givenUp = what === 'discard';
    world.session.answerLeave(what);
  };

  let ways = 0;
  const wayOut = () => {
    const to = [A.id, world.entryB.id, idX, 'projects'][pick(4)]!;

    // the open one, chosen first, is no way out
    if (to === idX && ways === 0) {
      return;
    }

    // under a question no row can be pressed
    if (world.now().leaveQuestion !== null) {
      return;
    }

    ways += 1;

    if (inHand) {
      drawn.wayOutInHand += 1;
    }

    if (ways > 1) {
      drawn.secondWay += 1;
    }

    if (to === 'projects') {
      drawn.toProjects += 1;
    }

    if (to === idX) {
      drawn.backToOpen += 1;
    }

    trace.push(`choose ${world.nameOf(to) ?? to}`);
    goal = to;

    if (to === 'projects') {
      world.session.leave();
    } else {
      world.session.select(to);
    }
  };

  if (random() < 0.3) {
    add('edit');
  }

  // a new link needs the sheet live at the release; a renaming closes it by its own rule (design-952.md, part 6)
  const link = random() < 0.4;

  const pressed = () => {
    if (beside) {
      return 'a press beside the sheet';
    }

    if (link) {
      return 'a link in hand';
    }

    return 'a node in hand';
  };

  trace.push(pressed());
  await mouse.down(beside ? 'list' : 'node');

  if (beside) {
    drawn.beside += 1;
    chaos = false;
    world.session.select(A.id);

    for (let i = 0; i < 10; i += 1) {
      while (parked.length > 0) {
        parked.shift()!();
      }

      await calm(12);
    }

    if (world.now().leaveQuestion === null) {
      expect(world.open(), say('a press beside the sheet keeps X')).toBe('Y');
    } else {
      expect(owed.length, say('a question about nothing')).toBeGreaterThan(0);
    }

    await mouse.up();
    world.session.dispose();

    return;
  }

  inHand = true;
  const steps = 3 + pick(6);

  for (let step = 0; step < steps; step += 1) {
    switch (step === 0 ? 0 : pick(10)) {
      case 0:
      case 1:
        wayOut();
        break;
      case 2:
      case 3:
        answer();
        break;
      case 4:
        if (link) {
          break;
        }

        trace.push('rename Y');
        drawn.renamedInHand += 1;
        void world.session.rename(A.id, `N${step}`);
        break;
      case 5:
        // a key on the sheet; a renaming under way may have closed it
        if (!live() || world.now().leaveQuestion !== null) {
          break;
        }

        drawn.editedInHand += 1;
        // after "Don't save" it goes with the rest (G-6, G-8)
        add('key');
        break;
      case 6:
        trace.push('the right button beside the sheet');
        drawn.secondButton += 1;
        await mouse.down('list', 'right');
        mouse.move('node');
        await mouse.up({ button: 'right' });
        break;
      case 7:
        if (!live() || world.now().leaveQuestion !== null) {
          break;
        }

        trace.push('Ctrl+S');

        if (ways > 0) {
          drawn.writeInHand += 1;
        }

        saves = true;
        void world.session.unsavedWork.save();
        break;
      default:
        mouse.move();
    }

    await calm(1 + pick(4));

    while (parked.length > 0 && random() < 0.6) {
      parked.splice(pick(parked.length), 1)[0]!();
    }
  }

  expect(inX(), say('X is not open at the release')).toBe(true);

  if (ways > 0 && world.now().session!.persistence.underWay() !== null) {
    drawn.writingAtRelease += 1;
  }

  if (random() < 0.1) {
    // the change of a lost release is lost without a way out too (G-11)
    trace.push('the release is lost, a move');
    drawn.releaseLost += 1;
    mouse.lose();
    await calm(20);
    expect(inX(), say('X is not open before the move')).toBe(true);
    inHand = false;
    mouse.move();
  } else {
    await mouse.up({
      drop: () => {
        if (link) {
          add('link');
        } else {
          // a node that is dragged gets there past a closed sheet
          given += 1;
          trace.push(`drop M${given}`);
          expect(inX(), say('X does not take the node')).toBe(true);
          world.addNode(`M${given}`);
          owed.push(`M${given}`);
        }

        inHand = false;
      },
    });
  }

  chaos = false;
  const settle = async () => {
    for (let i = 0; i < 60; i += 1) {
      while (parked.length > 0) {
        parked.shift()!();
      }

      await calm(12);

      if (!world.now().isBusy) {
        break;
      }
    }

    await calm();
  };

  await settle();

  for (let i = 0; i < 4 && world.now().leaveQuestion !== null; i += 1) {
    answer();
    await settle();
  }

  expect(problems).toEqual([]);
  const { session, isBusy: busy, isUnlocked: unlocked, leaveQuestion, notice } = world.now();

  expect([busy, unlocked === true], say('something never ended')).toEqual([false, false]);
  const file = (await world.files.json('schemas/x.json')) as { nodes: { name: string }[] };
  const written = file.nodes.map((node) => node.name);
  const shown = inX()
    ? Object.values(session!.store.getState().schema.nodes).map((node) => node.name)
    : [];

  expect(
    owed.filter((name) => ![...written, ...shown].includes(name)),
    say('changes of X are gone without a word'),
  ).toEqual([]);

  if (!autosave && !saves) {
    expect(
      written.filter((name) => name.startsWith('M')),
      say('written unasked with autosave off'),
    ).toEqual([]);
  }

  if (goal !== null && !refused && leaveQuestion === null) {
    drawn.arrived += 1;

    if (goal === 'projects') {
      expect(left, say('has not left')).toBe(true);
    } else {
      expect(session?.schemaId, say(`the last choice is not open, ${notice?.kind}`)).toBe(goal);
    }
  }

  world.session.dispose();
}

it.each([1, 100_001, 200_001])(
  `${RUNS} random runs with a gesture on the sheet, from seed %i`,
  async (from) => {
    for (const what of Object.keys(drawn) as (keyof typeof drawn)[]) {
      drawn[what] = 0;
    }

    for (let seed = from; seed < from + RUNS; seed += 1) {
      await runDrawn(seed);
    }

    for (const [what, times] of Object.entries(drawn)) {
      expect(times, `${what}: ${JSON.stringify(drawn)}`).toBeGreaterThan(RUNS / 100);
    }
  },
  240_000,
);

/** How often the runs with an operation confirmed under a gesture met what they are for (SSD-958). */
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

/**
 * SSD-958: gestures on the sheet of X while names, deletions and a creation are confirmed by keys over a slow disk.
 * While a button is held on the sheet, and the open schema is not to be deleted, X is open and takes the mouse
 * (FR-1, FR-2); with no button the sheet is closed under an operation that X was not changed under (FR-4); what the
 * gesture has put into X is on the disk at the end; the new schema is open exactly when nothing changed X (G-2).
 */
async function runOperations(seed: number): Promise<void> {
  const random = mulberry32(seed);
  const pick = (total: number) => Math.floor(random() * total);
  const trace: string[] = [];
  const say = (what: string) => `seed ${seed}: ${what}\n${trace.join(' | ')}`;
  const world = await createWorld();
  const idX = world.now().session!.schemaId;
  const mouse = mountMouse();
  const parked: (() => void)[] = [];
  let chaos = true;
  let refused = false;

  world.disk.before = async (op, path, stage) => {
    if (!chaos || stage !== 'call') {
      return;
    }

    if (random() < 0.5) {
      await new Promise<void>((go) => parked.push(go));
    }

    if (op === 'writeText' && path.endsWith('project.json') && random() < 0.05) {
      trace.push('refuse');
      refused = true;
      inHandMet.refused += 1;

      throw new StorageError('io', 'refused', { path });
    }
  };

  let held = false;
  let gone = false;
  let creation = false;
  let changedSince = false;
  // the new schema is not opened over what is confirmed during the creation (SSD-905)
  let confirmedSince = false;
  let creating = false;
  let pending = 0;
  const owed: string[] = [];
  const problems: string[] = [];
  const check = (holds: boolean, what: string) => {
    if (!holds) {
      problems.push(say(what));
    }
  };

  const open = () => world.now().session?.schemaId;
  const live = () => !world.now().isBusy || world.now().isUnlocked === true;

  world.session.subscribe(() => {
    if (!held || gone) {
      return;
    }

    check(open() === idX, 'X is replaced under the button');
    check(live(), 'the sheet is closed under the button');
  });
  const press = async () => {
    if (world.now().isBusy) {
      inHandMet.pressedAgain += 1;
    }

    held = true;
    trace.push('press');
    await mouse.down('node');
  };

  const change = () => {
    const name = `M${owed.length}`;

    world.addNode(name);
    owed.push(name);
    inHandMet.changed += 1;

    if (creation) {
      changedSince = true;
    }
  };

  const release = async () => {
    const edits = random() < 0.5 && !gone && open() === idX;

    held = false;

    if (pending > 0) {
      inHandMet.releasedInOperation += 1;
    }

    trace.push(edits ? 'release with a change' : 'release');
    await mouse.up({ drop: edits ? change : undefined });
  };

  const confirm = (label: string, run: () => Promise<{ ok: boolean }>) => {
    trace.push(label);

    if (pending > 0) {
      inHandMet.queued += 1;
    }

    if (creating) {
      confirmedSince = true;
    }

    pending += 1;
    void run().then((result) => {
      pending -= 1;
      trace.push(`${label}: ${result.ok}`);
    });
  };

  await press();
  const steps = 4 + pick(8);

  for (let step = 0; step < steps; step += 1) {
    switch (pick(10)) {
      case 0:
      case 1:
        inHandMet.renamed += 1;
        confirm(`rename ${step}`, () =>
          world.session.rename([idX, A.id, world.entryB.id][pick(3)]!, `N${step}`),
        );
        break;
      case 2:
        inHandMet.removedOther += 1;
        confirm('remove another', () =>
          world.session.remove(random() < 0.5 ? A.id : world.entryB.id),
        );
        break;
      case 3:
        if (random() < 0.3) {
          inHandMet.removedOpen += 1;
          gone = true;
          confirm('remove X', () => world.session.remove(idX));
        }

        break;
      case 4:
      case 5:
        // a creation is taken only when nothing runs
        if (creation || pending > 0 || world.now().isBusy) {
          break;
        }

        creation = true;
        inHandMet.created += 1;

        if (held) {
          inHandMet.createdUnderPress += 1;
        }

        confirm('create', () =>
          world.session.create('Zulu').finally(() => {
            creating = false;
          }),
        );
        creating = true;
        break;
      case 6:
        if (held) {
          await release();
        }

        break;
      case 7:
        // a sheet that is closed takes no press
        if (!held && live() && open() === idX) {
          await press();
        }

        break;
      case 8:
        if (!held) {
          break;
        }

        inHandMet.otherButton += 1;
        await mouse.down('list', 'right');
        mouse.move('node');
        await mouse.up({ button: 'right' });
        break;
      default:
        if (held) {
          mouse.move();
        }
    }

    await calm(1 + pick(4));

    if (held && !gone) {
      check(open() === idX, 'X is not open under the button');
      check(live(), 'the sheet does not take the mouse under the button');
    }

    while (parked.length > 0 && random() < 0.5) {
      parked.splice(pick(parked.length), 1)[0]!();
    }
  }

  chaos = false;

  if (held) {
    if (random() < 0.1) {
      trace.push('lost, a move');
      inHandMet.lost += 1;
      held = false;
      mouse.lose();
      mouse.move();
    } else {
      await release();
    }
  }

  for (let i = 0; i < 60; i += 1) {
    while (parked.length > 0) {
      parked.shift()!();
    }

    await calm(12);

    if (!world.now().isBusy && pending === 0) {
      break;
    }
  }

  await calm();
  check(
    pending === 0 && !world.now().isBusy && world.now().isUnlocked !== true,
    'something never ended',
  );
  // the autosave waits a while after the last change
  await world.session.unsavedWork.flush();
  await calm();

  if (!gone) {
    const file = (await world.files.json('schemas/x.json')) as { nodes: { name: string }[] };
    const written = file.nodes.map((node) => node.name);

    check(
      owed.every((name) => written.includes(name)),
      'a change of the gesture is not on the disk',
    );
  }

  const made = world.names().includes('Zulu');

  if (creation && !gone && !refused && made) {
    if (changedSince || confirmedSince) {
      inHandMet.keptX += 1;
      check(open() === idX, 'X with a change or a confirmed operation behind is left');
    } else if (open() !== idX) {
      inHandMet.openedNew += 1;
    } else {
      check(false, 'nothing changed X and the new schema is not open');
    }
  }

  expect(problems[0], problems[0]).toBeUndefined();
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
