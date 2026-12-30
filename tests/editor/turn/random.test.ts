// SSD-949 (tester): random runs of everything confirmed, chosen, begun and answered while the disk is slow or refuses.
// The rules are of the ticket: what is confirmed is carried out once and in order, or its failure is told (FR-3); the
// latest way out goes last, one chosen before a refused name or deletion does not go, one chosen after it does (FR-4);
// "to the projects" is off once something is begun (FR-10); no change of a schema or of its contracts is gone without
// "Don't save" or the deletion of the schema; the sign "a schema is on its way" goes with what called it off (SSD-959). RUNS=2000 for a long one.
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
  queued: boolean;
  /** Nothing confirmed was left before it: it runs, and what is confirmed now comes after it. */
  started?: boolean;
}

async function run(seed: number, met: Met): Promise<void> {
  const random = mulberry32(seed);
  const pick = (total: number) => Math.floor(random() * total);
  const trace: string[] = [];
  const say = (what: string) => `seed ${seed}: ${what}\n${trace.join(' | ')}`;
  const autosave = random() < 0.6;

  if (!autosave) {
    met.autosaveOff += 1;
  }

  const world = await four({ autosave });
  const refusesX = autosave && random() < 0.35;

  trace.push(`autosave ${autosave}, X refused ${refusesX}`);
  let xRefused = refusesX;
  const parked: (() => void)[] = [];
  let chaos = true;
  let reading: string | null = null;

  world.disk.before = async (op, path, stage) => {
    if (stage !== 'call') {
      return;
    }

    if (chaos && random() < 0.5) {
      await new Promise<void>((go) => parked.push(go));
    }

    if (op === 'writeText' && xRefused && path.endsWith('/x.json')) {
      met.xRefused += 1;

      throw new StorageError('io', 'refused', { path });
    }

    if (!chaos) {
      return;
    }

    if (op === 'writeText' && path.endsWith('project.json') && random() < 0.1) {
      trace.push('refuse project.json');

      throw new StorageError('io', 'refused', { path });
    }

    if (op === 'readText' && /schemas\/[^/.]+\.json$/.test(path) && random() < 0.06) {
      trace.push(`refuse the read of ${path}`);
      reading = path;

      throw new StorageError('io', 'refused', { path });
    }
  };

  const problems: string[] = [];
  const check = (holds: boolean, what: string) => {
    if (!holds) {
      problems.push(say(what));
    }
  };

  const model = new Map(
    world
      .now()
      .project.manifest.schemas.map((listedEntry) => [listedEntry.id, listedEntry.name] as const),
  );
  const fileOf = new Map(
    world
      .now()
      .project.manifest.schemas.map((listedEntry) => [listedEntry.id, listedEntry.file] as const),
  );
  const name = (id: string | null | undefined) =>
    id === 'projects' ? id : (model.get(id ?? '') ?? id ?? 'nothing');
  /** Confirmed and not ended yet, in the order of the presses. */
  const waiting: string[] = [];
  const goingAway = new Set<string>();
  /** The schema each confirmed deletion is of. */
  const takes = new Map<string, string>();
  let refused = 0;
  let way: Way | null = null;
  let created: string | null = null;
  let running: 'open' | 'delete' | 'rename' | 'create' | null = null;
  let left = false;
  /** The schema whose opening runs: the same one chosen again is this very opening. */
  let startedTo: string | null = null;
  /** The guard of the window cancels a question of the way out, now or when it comes. */
  let closings = 0;
  /** The changes each schema still owes: on its sheet or on the disk. */
  const owed: { of: string; name: string; contract: boolean }[] = [];
  const forgive = (id: string | null | undefined) => {
    for (let i = owed.length - 1; i >= 0; i -= 1) {
      if (owed[i]!.of === id) {
        owed.splice(i, 1);
      }
    }
  };

  /** Something called the choice off, and nothing was on its way since (SSD-959). */
  let calledOff = false;
  /**
   * SSD-959: the sign "a schema is on its way" stands while a schema is, and from a failure or "Cancel" on it stands
   * only then. Looked at when nothing moves: every call of the disk under way is parked. Not under a question: what
   * is chosen then is decided by the answer.
   */
  const signRule = () => {
    const now = world.now();

    if (left || now.leaveQuestion !== null) {
      return;
    }

    const open = now.session?.schemaId;
    const chosen =
      way !== null && way.to !== 'projects' && way.refused === refused && way.to !== open;
    const removal = open !== undefined && waiting.some((line) => takes.get(line) === open);
    const sign = now.isSwitching ?? false;

    if (chosen || removal) {
      met.signOn += 1;

      if (calledOff && removal) {
        met.signKeptByADeletion += 1;
      }

      if (chosen && refused > 0) {
        met.signOnAgain += 1;
      }

      check(
        sign,
        `${chosen ? `${name(way!.to)} is chosen` : 'the open one is to be deleted'}, no sign`,
      );
    } else if (calledOff && now.isBusy) {
      met.signOffAfterACancel += 1;
      check(!sign, 'nothing is on its way, and the sign stands');
    }
  };

  /** "Don't save" was the last word about the open schema. */
  let given = false;

  const begins = () => {
    if (way === null || waiting.length > 0) {
      return;
    }

    way.started = true;
    startedTo = way.to;
  };

  /** A second deletion of what is gone does nothing, and is told a few turns later. */
  const owedFirst = () =>
    waiting.filter((line) => !takes.has(line) || model.has(takes.get(line)!)).length;
  const goes = (to: string) => {
    if (way === null || way.to !== to) {
      return;
    }

    check(
      way.refused === refused,
      `the way out to ${name(to)}, chosen before a refusal, goes after it`,
    );

    if (way.queued && !way.started && startedTo !== to) {
      check(owedFirst() <= 1, `the way out to ${name(to)} does not go last`);
    }

    if (way.refused > 0) {
      met.chosenAfterARefusal += 1;
    }

    way = null;
  };

  let before = world.now();

  world.session.subscribe(() => {
    const now = world.now();
    const last = before;

    before = now;

    if (now.leaveQuestion !== null && last.leaveQuestion === null) {
      met.asked += 1;

      if (now.isBusy || waiting.length > 0) {
        met.askedInTheQueue += 1;
      }

      trace.push('QUESTION');

      if (closings > 0) {
        way = null;
      }
    }

    if (now.notice?.kind === 'load' && now.notice !== last.notice) {
      trace.push(`NOT OPENED ${now.notice.name}`);
      met.readRefused += 1;
      // G-26: a schema deleted here is passed over without a word
      check([...model.values()].includes(now.notice.name), 'told of a schema that is gone');

      if (
        way !== null &&
        fileOf.get(way.to) !== undefined &&
        reading?.endsWith(fileOf.get(way.to)!)
      ) {
        way = null;
        calledOff = true;
      }
    }

    // "Save" that did not go through leaves the schema open, and says so
    if (now.notice?.kind === 'unsaved' && now.notice !== last.notice) {
      way = null;
      calledOff = true;
    }

    if (last.isBusy && !now.isBusy) {
      begins();
    }

    if (now.session === last.session) {
      return;
    }

    const id = now.session?.schemaId ?? null;

    trace.push(`OPEN ${name(id)}`);
    queueMicrotask(() => {
      if (startedTo === id) {
        startedTo = null;
      }
    });
    calledOff = false;
    met.opened += 1;

    if (given) {
      forgive(last.session?.schemaId);
    }

    given = false;

    if (id !== null) {
      check(
        now.project.manifest.schemas.some((listedEntry) => listedEntry.id === id),
        `${name(id)} is opened and is not in the list`,
      );
      // the neighbour of a deleted one is nobody's choice, even when it is the chosen one
      const from = last.session?.schemaId;

      if (from === undefined || takes.get(waiting[0] ?? '') !== from) {
        goes(id);
      }
    }

    begins();
  });
  world.onLeave.mockImplementation(() => {
    trace.push('LEFT');
    met.left += 1;
    check(!left, 'left twice');
    left = true;
    check(way?.to === 'projects', 'left, and that is not the latest choice');
    check(owedFirst() <= 1, 'left before what was confirmed');

    if (given) {
      forgive(world.now().session?.schemaId);
    }

    goes('projects');
  });

  let count = 0;
  const begun = () => {
    begin();

    if (way?.to === 'projects') {
      met.offByBegun += 1;
      way = null;
    }
  };

  const confirm = (what: 'rename' | 'remove') => {
    // a row that is gone from the list cannot be pressed
    const rows = world.now().project.manifest.schemas.map((listedEntry) => listedEntry.id);

    if (rows.length === 0) {
      return;
    }

    const id = rows[pick(rows.length)]!;

    begun();
    count += 1;
    const label = `${what} ${count} ${name(id)}`;

    trace.push(label);

    if (running !== null) {
      met[
        (
          {
            open: 'confirmedWhileOpening',
            delete: 'confirmedWhileDeleting',
            rename: 'confirmedWhileRenaming',
            create: 'confirmedWhileCreating',
          } as const
        )[running]
      ] += 1;
    }

    waiting.push(label);

    if (waiting.length > 1) {
      met.twoOrMore += 1;
    }

    if (what === 'remove') {
      if (goingAway.has(id)) {
        met.deletedTwice += 1;
      }

      if (id === world.now().session?.schemaId) {
        met.deletedOpen += 1;
      }

      goingAway.add(id);
      takes.set(label, id);
    }

    if (running === null) {
      running = what === 'remove' ? 'delete' : 'rename';
    }

    const to = `N${count}`;
    const { done } = {
      done: what === 'rename' ? world.session.rename(id, to) : world.session.remove(id),
    };

    void done.then((result) => {
      trace.push(`${label}: ${result.ok}`);
      check(waiting[0] === label, `${label} is not carried out in its turn`);
      waiting.splice(waiting.indexOf(label), 1);

      if (!result.ok) {
        met.confirmedRefused += 1;
        refused += 1;
        calledOff = true;
        check(result.error !== null, `${label} is lost without a word`);
        check(world.now().notice !== null, `${label} is refused and nothing is told`);

        if (way !== null && way.refused < refused) {
          met.stoppedByARefusal += 1;
        }

        if (what === 'remove') {
          goingAway.delete(id);
        } else if (!model.has(id)) {
          met.renamedDeleted += 1;
        }
      } else if (what === 'remove') {
        model.delete(id);
        forgive(id);

        if (way?.to === id) {
          way = null;
        }
      } else {
        check(model.has(id), `${label}: a deleted schema is renamed`);
        model.set(id, to);
      }

      begins();
    });
  };

  const choose = (again?: string) => {
    const rows = world.now().project.manifest.schemas.map((listedEntry) => listedEntry.id);

    if (rows.length === 0) {
      return;
    }

    const id = again ?? rows[pick(rows.length)]!;

    if (!rows.includes(id)) {
      return;
    }

    const busy = world.now().isBusy || waiting.length > 0;
    const open = world.now().session?.schemaId;

    if (!busy && open === id) {
      return;
    }

    trace.push(`choose ${name(id)}`);

    if (busy) {
      met.chosenWhileBusy += 1;

      if (id === open) {
        met.choseTheOpen += 1;
      }

      if (goingAway.has(id)) {
        met.choseAGoingOne += 1;
      }

      if (way !== null) {
        met.chosenTwice += 1;
      }

      if (way?.to === 'projects') {
        met.offByARow += 1;
      }

      if (way?.to === id && way.refused < refused) {
        met.sameAfterARefusal += 1;
      }
    }

    // the row of a schema that is gone by now is passed over, and the choice before it stands
    if (model.has(id)) {
      way = { to: id, refused, queued: busy, started: way?.to === id && way.started };
    }

    // chosen anew: from now on it is its own way, also when it is the open one (SSD-924)
    calledOff = false;

    if (!busy) {
      startedTo = id;
    }

    running ??= 'open';
    world.session.select(id);
  };

  const answer = () => {
    if (world.now().leaveQuestion === null) {
      return;
    }

    const what = (['save', 'discard', 'cancel'] as const)[pick(3)]!;

    trace.push(what);

    if (world.now().isBusy) {
      met.answeredInTheQueue += 1;
    }

    if (what === 'cancel') {
      met.cancelled += 1;
      way = null;
      calledOff = true;
    }

    if (what === 'discard') {
      met.discarded += 1;
      given = true;
    }

    if (what === 'save') {
      met.savedByAnswer += 1;

      if (random() < 0.5) {
        xRefused = false;
      }
    }

    if (what !== 'cancel') {
      begins();
    }

    world.session.answerLeave(what);
  };

  const edit = async () => {
    const open = world.now().session;

    // the sheet takes nothing while something runs or is asked
    if (open === null || world.now().isBusy || world.now().leaveQuestion !== null) {
      return;
    }

    count += 1;
    given = false;
    const id = open.schemaId;
    const both = (id === world.x || id === world.y) && random() < 0.5;

    if (both) {
      const entered = Promise.resolve(open.contracts.enter()).catch(() => undefined);
      let ready = false;

      void entered.then(() => {
        ready = true;
      });

      for (let i = 0; i < 20 && !ready; i += 1) {
        while (parked.length > 0) {
          parked.shift()!();
        }

        await calm(8);
      }

      if (
        world.now().session !== open ||
        world.now().isBusy ||
        open.store.getState().contracts.kind !== 'ready'
      ) {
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

      met.contractsEdited += 1;
      owed.push({ of: id, name: `C${count}`, contract: true });
      trace.push(`contract C${count} in ${name(id)}`);
    } else {
      world.edit(`M${count}`);
      met.edited += 1;
      owed.push({ of: id, name: `M${count}`, contract: false });
      trace.push(`edit M${count} in ${name(id)}`);
    }
  };

  /** The list, the files and what the user has done are one thing. */
  const onDisk = async (when: string) => {
    const { schemas } = await world.files.manifest();

    for (const { id, file } of schemas) {
      fileOf.set(id, file);
      const text = JSON.parse(await world.disk.inner.readText(`/projects/p/${file}`)) as {
        id: string;
      };

      expect(text.id, say(`${when}: the file of ${name(id)}`)).toBe(id);
    }

    const open = left ? null : world.now().session;

    for (const { of, name: what, contract } of owed) {
      const file = fileOf.get(of)!;
      const text = await world.disk.inner
        .readText(`/projects/p/${contract ? contractsFileOf(file) : file}`)
        .catch(() => '');
      const state = open?.schemaId === of ? open.store.getState() : null;
      const shown = JSON.stringify(contract ? state?.contracts : state?.schema) ?? '';

      expect(
        text.includes(`"${what}"`) || shown.includes(`"${what}"`),
        say(`${when}: ${what} of ${name(of)} is gone without a word`),
      ).toBe(true);
    }
  };

  const isFree = () =>
    !world.now().isBusy && waiting.length === 0 && world.now().leaveQuestion === null;

  if (random() < 0.6) {
    await edit();
  }

  if (random() < 0.3) {
    await edit();
  }

  for (let step = 0; step < STEPS && !left; step += 1) {
    if (isFree()) {
      running = null;
      startedTo = null;
      await calm(8);

      if (isFree() && parked.length === 0) {
        await onDisk('at rest');
      }
    }

    if (left) {
      break;
    }

    // not at every step: the wait lets the steps under way go on to their next call
    if (seed % 2 === 0) {
      await calm(30);
      signRule();

      if (left) {
        break;
      }
    }

    // the question is over everything else
    const act = world.now().leaveQuestion !== null ? 99 : pick(13);

    // what did not go because of a refusal is asked for again, and sometimes that is the last word
    if (
      act !== 99 &&
      way !== null &&
      way.refused < refused &&
      way.to !== 'projects' &&
      random() < 0.4
    ) {
      choose(way.to);

      if (random() < 0.4) {
        break;
      }

      continue;
    }

    if (act === 99) {
      if (random() < 0.5) {
        answer();
      }
    } else if (act < 3) {
      confirm('rename');
    } else if (act < 5) {
      confirm('remove');
    } else if (act < 8) {
      choose();
    } else if (act === 8) {
      trace.push('leave');
      const busy = world.now().isBusy || waiting.length > 0;

      if (busy && way !== null) {
        met.chosenTwice += 1;
      }

      way = { to: 'projects', refused, queued: busy };
      running ??= 'open';
      world.session.leave();
    } else if (act === 9 || act === 10) {
      await edit();
    } else if (act === 11) {
      trace.push('begin');
      begun();

      if (random() < 0.3) {
        const busy = world.now().isBusy || waiting.length > 0;
        const label = `create ${(count += 1)}`;

        trace.push(label);

        if (busy) {
          met.createdInTheQueue += 1;
        } else if (world.now().leaveQuestion === null) {
          running = 'create';
          way = null;
        }

        void world.session.create(`Z${count}`).then((result) => {
          trace.push(`${label}: ${result.ok}`);

          if (busy) {
            check(!result.ok && result.error === null, 'a creation runs in the queue');
          } else if (!result.ok && result.error !== null) {
            refused += 1;
          }
        });
        const made = `Z${count}`;
        const stop = world.session.subscribe(() => {
          const entry = world
            .now()
            .project.manifest.schemas.find((listedEntry) => listedEntry.name === made);

          if (entry === undefined || model.has(entry.id)) {
            return;
          }

          stop();
          created = entry.id;
          model.set(entry.id, made);
          fileOf.set(entry.id, entry.file);
        });
      }
    } else if (random() < 0.4) {
      trace.push('close the window');
      met.windowClosed += 1;
      const already = [...waiting];

      closings += 1;

      if (world.now().leaveQuestion !== null) {
        way = null;
      }

      void world.session.unsavedWork.flush().then(() => {
        closings -= 1;
        check(
          already.filter((line) => waiting.includes(line)).length <= 1,
          'the window does not wait for what is confirmed',
        );
      });
    }

    if (random() < 0.6) {
      await calm(1 + pick(5));
    }

    while (parked.length > 0 && random() < 0.5) {
      parked.splice(pick(parked.length), 1)[0]!();
    }
  }

  chaos = false;

  for (let i = 0; i < 80; i += 1) {
    while (parked.length > 0) {
      parked.shift()!();
    }

    await calm(12);

    if (left) {
      break;
    }

    if (world.now().leaveQuestion !== null) {
      answer();
    } else if (isFree()) {
      break;
    }
  }

  await calm();
  expect(problems[0], problems[0]).toBeUndefined();
  expect([waiting, left || !world.now().isBusy], say('something never ended')).toEqual([[], true]);
  await onDisk('at the end');
  expect((await world.onDisk()).sort(), say('the disk')).toEqual([...model.values()].sort());
  const last = way as Way | null;

  if (last !== null && last.refused === refused) {
    if (last.to === 'projects') {
      expect(left, say('has not left')).toBe(true);
    } else {
      expect(name(world.open()), say('the latest choice is not open')).toBe(name(last.to));
    }
  }

  if (!left) {
    expect(world.now().isSwitching ?? false, say('a schema is on its way for ever')).toBe(false);

    if (world.open() !== null) {
      expect(model.has(world.open()!), say('a deleted one is open')).toBe(true);
    }

    if (created !== null) {
      expect(typeof created).toBe('string');
    }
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

    for (const [what, times] of Object.entries(met)) {
      expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(0);
    }
  });
});
