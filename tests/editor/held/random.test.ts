// SSD-905 (tester): random runs of what the user confirms, begins and chooses from a creation to the end of the queue
// behind it, over a disk where any call may stop or be refused. What must hold comes from FR-1…FR-5, FR-9, G-14, G-26,
// G-32 and G-34: everything confirmed is carried out once, in the order of the presses, or its failure is told; the new
// schema is not opened over what is begun or confirmed; the latest way out goes last. SSD-949, FR-4: one chosen before a
// failure does not go, one chosen after it does.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StorageError } from '../../../src/storage/errors';
import { A, calm, world } from './support';

const RUNS = 1500;
const STEPS = 14;

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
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

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

async function run(seed: number): Promise<void> {
  const rand = mulberry32(seed);
  const pick = (n: number) => Math.floor(rand() * n);
  const trace: string[] = [];
  const say = (what: string) => `seed ${seed}: ${what}\n${trace.join(' | ')}`;
  const w = await world();
  const x = w.now().session!.schemaId;
  const parked: (() => void)[] = [];
  let chaos = true;
  w.disk.before = async (op, path, stage) => {
    if (!chaos || stage !== 'call') return;
    if (rand() < 0.45) await new Promise<void>((go) => parked.push(go));
    if (op === 'writeText' && rand() < 0.04) {
      trace.push(`refuse ${path}`);
      throw new StorageError('io', 'refused', { path });
    }
  };

  /** The names of the project as the successful actions make them. */
  const model = new Map(w.now().project.manifest.schemas.map((e) => [e.id, e.name] as const));
  const waiting: string[] = [];
  const holds: (() => void)[] = [];
  const problems: string[] = [];
  const check = (holds: boolean, what: string) => void (holds || problems.push(say(what)));
  /** The last of the queue may be told a few turns after it is done; that it was done is seen at the end. */
  const toldLate = () => waiting.filter((label) => !again.has(label)).length <= 1;
  /** Second deletions of one schema: nothing is done for them. */
  const again = new Set<string>();
  /** The failures told so far, and how many of them there were when the way out was chosen. */
  let failures = 0;
  let chosenAt = 0;
  const failed = () => failures > 0;
  const stopped = () => failures > chosenAt;
  let told = w.now().notice;
  let wayOut: string | null = null;
  const chooses = (way: string) => {
    wayOut = way;
    chosenAt = failures;
    if (failures > 0) met.chosenAfterAFailure += 1;
  };
  let creation: 'runs' | 'ok' | 'failed' = 'runs';
  let zed: string | null = null;
  let before = w.now().session;
  w.session.subscribe(() => {
    const { session, project, notice } = w.now();
    if (notice !== told && ['create', 'rename', 'delete'].includes(notice?.kind ?? ''))
      failures += 1;
    told = notice;
    zed ??= project.manifest.schemas.find((e) => e.name === 'Zulu')?.id ?? null;
    if (session === before) return;
    const from = before?.schemaId;
    before = session;
    trace.push(`OPEN ${w.nameOf(session?.schemaId)}`);
    const byDeletion = deletedOf(from);
    if (session?.schemaId === zed && !byDeletion && wayOut !== zed) {
      met.openedNew += 1;
      check(holds.length === 0, 'the new schema is opened over what is begun');
      check(waiting.length === 0, 'the new schema is opened over what is confirmed');
    } else if (!byDeletion) {
      check(session?.schemaId === wayOut, 'a schema nobody has chosen is opened');
      check(toldLate(), 'the way out does not go last');
      check(!stopped(), 'the way out goes after a failure that came later than the choice');
      if (failed()) met.wentAfterAFailure += 1;
      met.chosen += 1;
    }
  });
  const asked = new Set<string>();
  const deletedOf = (id?: string) => id !== undefined && asked.has(id);
  w.onLeave.mockImplementation(() => {
    trace.push('LEFT');
    check(wayOut === 'projects', 'left, though something else was chosen later');
    check(toldLate(), 'left before what was confirmed');
    check(!stopped(), 'left after a failure that came later than the choice');
    if (failed()) met.wentAfterAFailure += 1;
    met.left += 1;
  });

  let count = 0;
  const confirm = (what: 'rename' | 'remove') => {
    const ids = [x, A.id, w.b.id, ...(zed === null ? [] : [zed])];
    const id = ids[pick(ids.length)]!;
    count += 1;
    const label = `${what} ${count} ${w.nameOf(id) ?? 'gone'}`;
    trace.push(label);
    met[creation === 'runs' ? 'confirmedInCreation' : 'confirmedInQueue'] += 1;
    waiting.push(label);
    if (waiting.length > 1) met.twoOrMore += 1;
    if (what === 'remove') {
      if (asked.has(id)) {
        met.deletedTwice += 1;
        again.add(label);
      }
      asked.add(id);
      if (id === x) met.deletedOpen += 1;
    }
    const name = `N${count}`;
    void (what === 'rename' ? w.session.rename(id, name) : w.session.remove(id)).then((result) => {
      trace.push(`${label}: ${result.ok}`);
      check(waiting[0] === label, `${label} is not carried out in its turn`);
      waiting.splice(waiting.indexOf(label), 1);
      if (!result.ok) {
        met.confirmedFailed += 1;
        check(result.error !== null, `${label} is lost without a word`);
        check(w.now().notice !== null, `${label} failed and nothing is told`);
      } else if (what === 'remove') model.delete(id);
      else {
        check(model.has(id), `${label}: a deleted schema is renamed`);
        model.set(id, name);
      }
    });
  };

  void w.session.create('Zulu').then((result) => {
    creation = result.ok ? 'ok' : 'failed';
    trace.push(`created: ${result.ok}`);
    if (result.ok) model.set(zed!, model.get(zed!) ?? 'Zulu');
    else met.creationFailed += 1;
    if (holds.length > 0) met.heldToTheEnd += 1;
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
        holds.push(w.session.holdOpen!());
        break;
      case 4:
        trace.push('end');
        holds.shift()?.();
        break;
      case 5: {
        const row = [x, A.id, w.b.id][pick(3)]!;
        // what did not open because of a failure is mostly clicked again
        const same: boolean = stopped() && wayOut !== null && wayOut !== 'projects' && step % 3 > 0;
        const id: string = same ? wayOut! : row;
        trace.push(`choose ${w.nameOf(id) ?? 'gone'}`);
        // a schema that is to be deleted by then is another story
        if (asked.has(id)) break;
        if (wayOut === id && stopped()) met.sameAfterARefusal += 1;
        chooses(id);
        w.session.select(id);
        break;
      }
      case 6:
        if (rand() < 0.4) {
          trace.push('leave');
          chooses('projects');
          w.session.leave();
        }
        break;
      case 7:
        trace.push('create');
        met.createdInQueue += 1;
        void w.session.create('More').then((result) => {
          check(!result.ok && result.error === null, 'a second creation runs in the queue');
        });
        break;
      default: {
        trace.push('close the window');
        met.windowClosed += 1;
        const already = [...waiting];
        const begun = creation === 'runs';
        void w.session.unsavedWork.flush().then(() => {
          const over = zed !== null || w.now().notice?.kind === 'create' || creation !== 'runs';
          check(!begun || over, 'the window does not wait for the creation');
          // the last one may be told a few turns later
          check(
            already.filter((l) => waiting.includes(l)).length <= 1,
            'the window does not wait for the queue',
          );
        });
      }
    }
    if (rand() < 0.6) await calm(1 + pick(4));
    while (parked.length > 0 && rand() < 0.5) parked.splice(pick(parked.length), 1)[0]!();
  }
  chaos = false;
  for (let i = 0; i < 60; i += 1) {
    while (parked.length > 0) parked.shift()!();
    await calm(10);
    if (free() && !w.now().busy) break;
  }
  await calm();
  expect(problems[0], problems[0]).toBeUndefined();
  expect([waiting, w.now().busy, creation === 'runs'], say('something never ended')).toEqual([
    [],
    false,
    false,
  ]);
  expect(w.names(), say('the list')).toEqual([...model.values()]);
  expect(await w.onDisk(), say('the disk')).toEqual([...model.values()]);
  const now = w.now().session?.schemaId ?? null;
  if (wayOut !== null && stopped()) met.wayOutCancelled += 1;
  if (wayOut !== null && wayOut !== 'projects' && !stopped() && model.has(wayOut) && !asked.has(x))
    expect(now, say('the chosen schema is not open')).toBe(wayOut);
  if (wayOut === 'projects' && !stopped())
    expect(w.onLeave, say('has not left')).toHaveBeenCalledTimes(1);
  // a way out that went over the notice takes it off, as any click does
  if (stopped() || (failed() && wayOut === null))
    expect(w.now().notice, say('a failure is not on the screen')).not.toBeNull();
  if (now !== null) expect(model.has(now), say('a deleted schema is open')).toBe(true);
}

it(`${RUNS} random runs`, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) await run(seed);
  // a failure, the end of its choice and the same choice again rarely fit in one queue: turn/random.test.ts has more
  for (const [what, times] of Object.entries(met))
    expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(
      what === 'sameAfterARefusal' ? 0 : RUNS / 100,
    );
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
  const rand = mulberry32(seed);
  const pick = (n: number) => Math.floor(rand() * n);
  const trace: string[] = [];
  const say = (what: string) => `seed ${seed}: ${what}\n${trace.join(' | ')}`;
  const autosave = rand() < 0.35;
  const w = await world({ autosave });
  const x = w.now().session!.schemaId;
  const refuses = autosave && rand() < 0.7;
  const refusesNew = rand() < 0.15;
  trace.push(`autosave ${autosave}, X refused ${refuses}, Z refused ${refusesNew}`);
  const parked: (() => void)[] = [];
  let chaos = true;
  w.disk.before = async (op, path, stage) => {
    if (stage !== 'call') return;
    if (chaos && rand() < 0.5) await new Promise<void>((go) => parked.push(go));
    if (op !== 'writeText') return;
    if ((refuses && path.endsWith('schemas/x.json')) || (refusesNew && path.endsWith('zulu.json')))
      throw new StorageError('io', 'refused', { path });
  };

  /** The names of the nodes the user has put into X and has not given up. */
  let owed: string[] = [];
  let given = 0;
  /** "Don't save" was the last word about these changes. */
  let allowed = false;
  let left = false;
  const add = () => {
    given += 1;
    w.addNode(`M${given}`);
    if (w.now().session!.schemaId !== x) return;
    owed.push(`M${given}`);
    allowed = false;
    trace.push(`edit M${given}`);
  };
  let before = w.now().session;
  w.session.subscribe(() => {
    const { session } = w.now();
    if (session === before) return;
    trace.push(`OPEN ${w.nameOf(session?.schemaId)}`);
    if (before?.schemaId === x) {
      kept.leftX += 1;
      if (allowed) owed = [];
    }
    before = session;
  });
  w.onLeave.mockImplementation(() => {
    trace.push('LEFT');
    left = true;
    if (allowed) owed = [];
  });
  const answer = () => {
    if (w.now().leaveQuestion === null) return;
    kept.asked += 1;
    const what = (['save', 'discard', 'cancel'] as const)[pick(3)]!;
    trace.push(what);
    if (what === 'discard') {
      kept.discarded += 1;
      allowed = w.now().session?.schemaId === x;
    }
    w.session.answerLeave(what);
  };
  /** On the screen or on the disk, or given up by the answer. */
  const nothingLost = async (when: string) => {
    const { session } = w.now();
    const file = (await w.files.json('schemas/x.json')) as { nodes: { name: string }[] };
    const onScreen =
      session?.schemaId === x && !left
        ? Object.values(session.store.getState().schema.nodes).map((n) => n.name)
        : [];
    const there = [...file.nodes.map((n) => n.name), ...onScreen];
    expect(
      owed.filter((name) => !there.includes(name)),
      say(`${when}: changes of X are gone without a word`),
    ).toEqual([]);
  };
  const settle = async () => {
    chaos = false;
    for (let i = 0; i < 60; i += 1) {
      while (parked.length > 0) parked.shift()!();
      await calm(12);
      if (!w.now().busy) break;
    }
    await calm();
  };
  const mouse = (type: 'mousedown' | 'mouseup') =>
    document.dispatchEvent(
      new MouseEvent(type, { bubbles: true, buttons: type === 'mousedown' ? 1 : 0 }),
    );

  if (rand() < 0.85) add();
  if (rand() < 0.25) {
    trace.push('Ctrl+S');
    kept.writing += 1;
    void w.session.unsavedWork.save();
    await calm(1 + pick(6));
    if (rand() < 0.7) add();
  }
  const pressed = rand() < 0.7;
  if (pressed) mouse('mousedown');
  trace.push(pressed ? '"+" and a press' : '"+" and Enter');
  let creation: 'runs' | 'ok' | 'failed' = 'runs';
  void w.session.create('Zulu').then((result) => {
    creation = result.ok ? 'ok' : 'failed';
    trace.push(`created: ${result.ok}`);
    if (refusesNew && !result.ok) kept.creationFailed += 1;
    if (w.now().session?.schemaId !== x) return;
    // "Don't save" was about this creation; the next way out of X has to ask again
    allowed = false;
    if (
      result.ok &&
      holds.length === 0 &&
      begun &&
      w.now().session!.persistence.hasUnsavedChanges()
    )
      kept.closedEarly += 1;
  });
  let held = pressed;
  const holds: (() => void)[] = [];
  let begun = false;
  const others = [A.id, w.b.id];
  for (let step = 0; step < STEPS && creation === 'runs' && !left; step += 1) {
    switch (pick(10)) {
      case 0:
      case 1:
      case 2:
        trace.push('begin');
        begun = true;
        holds.push(w.session.holdOpen!());
        break;
      case 3:
      case 4:
        trace.push('end');
        holds.shift()?.();
        break;
      case 5:
        if (w.now().busy && w.now().unlocked && w.now().session?.schemaId === x) {
          kept.editedInCreation += 1;
          add();
        }
        break;
      case 6:
        trace.push('rename Y');
        void w.session.rename(A.id, `N${step}`);
        break;
      case 7: {
        const way = pick(4);
        if (way > 2) break;
        trace.push(way < 2 ? 'choose' : 'leave');
        if (way < 2) w.session.select(others[way]!);
        else w.session.leave();
        break;
      }
      case 8:
        if (rand() < 0.3) {
          trace.push('close the window, "Cancel"');
          kept.windowClosed += 1;
          w.session.unsavedWork.holdDrafts?.();
          void w.session.unsavedWork.flush().then(() => w.session.unsavedWork.releaseDrafts?.());
        }
        break;
      default:
        answer();
    }
    if (held && rand() < 0.4) {
      trace.push('release');
      held = false;
      mouse('mouseup');
      await new Promise((done) => setTimeout(done, 0));
    }
    await calm(1 + pick(5));
    while (parked.length > 0 && rand() < 0.5) parked.splice(pick(parked.length), 1)[0]!();
  }
  if (held) mouse('mouseup');
  await new Promise((done) => setTimeout(done, 1));
  await settle();
  answer();
  await settle();
  if (w.now().session?.persistence.lastError) kept.refused += 1;
  await nothingLost('after the creation');
  // then the ways out of what is open
  const zed = w.now().project.manifest.schemas.find((e) => e.name === 'Zulu')?.id;
  for (const way of [zed, others[pick(2)], x, 'projects']) {
    if (way === undefined || left) continue;
    trace.push(`then ${w.nameOf(way) ?? way}`);
    if (way === 'projects') w.session.leave();
    else w.session.select(way);
    await settle();
    answer();
    await settle();
    await nothingLost(`the way out, ${w.nameOf(way) ?? way}`);
  }
  expect(w.now().busy, say('something never ended')).toBe(false);
}

it(`${RUNS} random runs with unsaved changes`, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) await runUnsaved(seed);
  for (const [what, times] of Object.entries(kept))
    expect(times, `${what}: ${JSON.stringify(kept)}`).toBeGreaterThan(RUNS / 100);
}, 240_000);
