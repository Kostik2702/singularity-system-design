// SSD-868 (tester): random runs of everything the user can do while the first schema X is still being read. Any read of a
// schema and any write may be kept or refused, the read of X ends at any point, well or not. What must hold comes from
// FR-1…FR-6: the open schema changes only by an action of the user or by the first opening of X while nothing is open;
// no edit is gone without "Don't save" or the deletion of its schema; the wait never comes back; a deleted schema is not
// opened; X is read once by itself and once for each ordinary opening; everything ends.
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

async function run(seed: number): Promise<void> {
  const random = mulberry32(seed);
  const pick = (total: number) => Math.floor(random() * total);
  const trace: string[] = [];
  const say = (what: string) => `seed ${seed}: ${what}\n${trace.join(' | ')}`;
  const disk = new ModelDisk();

  await putProject(disk.inner, DIR);
  const size = 1 + pick(3);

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

  const files = folder(disk.inner, DIR);
  const initial = ok(await openProject(disk, DIR));

  const parked: Kept[] = [];
  // StrictMode calls `start` twice: two reads of X that nobody asked for
  const strict = random() < 0.25;
  const starts = strict ? 2 : 1;
  const xRead = { left: starts, well: false, failed: false };
  let chaos = true;
  const park = (what: string) =>
    new Promise<void>((resolve, reject) => {
      trace.push(`keep ${what}`);
      parked.push({ what, end: (well) => (well ? resolve() : reject(refused())) });
    });

  disk.keep = (what) => {
    // the first read of X is always kept: where it ends is what the runs vary
    if (what.endsWith('/x.json') && xRead.left > 0) {
      xRead.left -= 1;

      return park('first read');
    }

    const again = what.endsWith('/x.json');

    if (again) {
      check(!now().isLoading, 'X is read again while it is awaited');
    }

    if (!chaos) {
      return;
    }

    if (random() < 0.35) {
      return park(what);
    }

    if (random() < 0.1) {
      if (again) {
        xFailedForUser += 1;
      }

      throw refused();
    }
  };

  disk.before = (op, path, stage) => {
    if (!chaos || op !== 'writeText' || stage !== 'call') {
      return;
    }

    if (random() < 0.3) {
      return park(`write ${path}`);
    }

    if (random() < 0.08) {
      throw refused();
    }
  };

  const settings = { autosave: random() < 0.5 };
  let left = 0;
  /** "To the projects" is the latest choice, and nothing was begun after it (SSD-949, FR-10). */
  let leaving = false;
  const session = createProjectSession({
    storage: disk,
    initial,
    isAutosaveOn: () => settings.autosave,
    onLeave: () => {
      left += 1;
      met.left += 1;
      check(leaving, 'left, though something was begun or chosen after "to the projects"');
    },
  });
  const now = () => session.getSnapshot();

  /** What the user has asked for since nothing was under way. */
  let asked: { chosen: Set<string>; created: boolean; removed: Set<string> } = {
    chosen: new Set(),
    created: false,
    removed: new Set(),
  };
  const known = new Set(initial.manifest.schemas.map((listedEntry) => listedEntry.id));
  const edits: { name: string; of: Session }[] = [];
  const discarded = new Set<Session>();
  const removed = new Set<string>();
  const openedOnce = new Set<Session>();
  let previous = now();
  let everOpened = false;
  /** Ordinary openings of X, and ordinary reads of it that failed. */
  let xByUser = 0;
  let xFailedForUser = 0;
  /** The click on a row while a creation or a rename runs: it is carried out when that one is done (SSD-382, G-14). */
  let waiting: string | null = null;
  const problems: string[] = [];
  const check = (holds: boolean, what: string) => {
    if (!holds) {
      problems.push(say(what));
    }
  };

  session.subscribe(() => {
    const state = now();
    const before = previous;

    previous = state;
    check(before.isLoading || !state.isLoading, 'the wait came back');

    // the question about the open schema stays in front of the user, the click goes
    if (state.leaveQuestion !== null) {
      waiting = null;
    }

    if (state.notice?.kind === 'load' && state.notice !== before.notice && !state.isBusy) {
      // only the first read reports without an action of the user
      check(state.session === null, 'the failed read of X is told over an open schema');
      check(before.notice === null, 'the failed read of X took away the notice of an action');
      check(xRead.failed, 'a failure is told although X was read');
    }

    // no name of a schema in these runs is an id: an id here is a schema no longer in the list (SSD-949, G-26)
    if (state.notice?.kind === 'load' && state.notice !== before.notice) {
      check(!known.has(state.notice.name), 'a deleted schema is reported as failed to open');
    }

    if (state.session === before.session) {
      return;
    }

    const id = state.session?.schemaId ?? null;

    trace.push(`OPEN ${id}${state.isBusy ? ' busy' : ''}`);

    if (id !== null) {
      check(
        state.project.manifest.schemas.some((listedEntry) => listedEntry.id === id) &&
          !removed.has(id),
        'a deleted schema was opened',
      );
      check(!openedOnce.has(state.session!), 'the same session was opened again');
      openedOnce.add(state.session!);
    }

    if (!state.isBusy) {
      check(
        before.session === null && !everOpened && id === CONTRACTS_PATH_X.id && xRead.well,
        `${id} was opened without an action of the user over ${before.session?.schemaId ?? null}`,
      );
      met.openedByItself += 1;

      if (before.notice !== null) {
        met.openedAfterAnAction += 1;
      }
    } else {
      const replaced = [...asked.removed].some(
        (gone) =>
          gone === before.session?.schemaId ||
          (before.session === null && gone === CONTRACTS_PATH_X.id),
      );
      const byUser =
        id === null
          ? replaced
          : asked.chosen.has(id) || (asked.created && !known.has(id)) || replaced;

      check(byUser, `${id} was opened, which the user has not asked for`);

      if (id === CONTRACTS_PATH_X.id) {
        xByUser += 1;
      }
    }

    if (id !== null) {
      everOpened = true;
      known.add(id);
    }
  });

  const pending = new Set<Promise<unknown>>();
  const track = <Value,>(promise: Promise<Value>): Promise<Value> => {
    pending.add(promise);
    const done = () => {
      pending.delete(promise);
    };

    promise.then(done, done);

    return promise;
  };

  const thenTheClick = (running: boolean, done: Promise<{ ok: boolean }>) => {
    if (!running) {
      return;
    }

    waiting = null;
    void done.then(({ ok: went }) => {
      const id = waiting;

      waiting = null;

      if (!went || id === null) {
        return;
      }

      // gone by the time its turn comes: passed over, the open schema stays (SSD-949, FR-4, G-26)
      if (removed.has(id)) {
        rare.clickedADeleted += 1;

        return;
      }

      met.clickWaited += 1;
      const { isBusy: busy, session: open, isLoading: loading, leaveQuestion, notice } = now();
      const carried =
        busy ||
        leaveQuestion !== null ||
        open?.schemaId === id ||
        notice?.kind === 'load' ||
        (loading && id === CONTRACTS_PATH_X.id);

      check(carried, `the click on ${id} during the action was lost`);
    });
  };

  let down = false;
  let count = 0;
  const some = () => {
    const { schemas } = now().project.manifest;

    return schemas[pick(schemas.length)]?.id;
  };

  const idle = () => !now().isBusy && behind === 0 && now().leaveQuestion === null;
  const begin = () => {
    if (idle()) {
      asked = { chosen: new Set(), created: false, removed: new Set() };
    }
  };

  // SSD-905, SSD-949: a renaming or a deletion confirmed while any action, or what was confirmed behind it, runs is
  // carried out in its turn, the question about the open schema standing or not (SSD-949, FR-3, G-24).
  let behind = 0;
  const inTurn = () => now().isBusy || behind > 0;
  const takesItsTurn = (what: string, done: Promise<SchemaOperationResult>) => {
    behind += 1;
    void done.then((result) => {
      behind -= 1;
      check(result.ok || result.error !== null, `${what} behind an action is lost`);
    });
  };

  const deletions = new Map<string, number>();
  const remove = (id: string) => {
    const queued = inTurn();
    const runs = idle() || queued || now().leaveQuestion !== null;

    begin();

    if (!runs) {
      return void track(session.remove(id));
    }

    if (id === CONTRACTS_PATH_X.id && now().isLoading) {
      met.deletedWhileAwaited += 1;
    }

    asked.removed.add(id);
    const done = track(session.remove(id));

    if (queued) {
      met.deletedBehindAnAction += 1;

      if (now().leaveQuestion !== null) {
        rare.deletedUnderTheQuestionBehind += 1;
      }

      takesItsTurn(`the deletion of ${id}`, done);
    }

    // two deletions of one schema may wait: the refusal of the first leaves the second asked for
    deletions.set(id, (deletions.get(id) ?? 0) + 1);
    void done.then((result) => {
      deletions.set(id, deletions.get(id)! - 1);
      // a second yes about a schema that is deleted already is passed over (SSD-949, G-12)
      check(result.ok || !removed.has(id), `the second deletion of ${id} is not passed over`);

      if (result.ok) {
        removed.add(id);
      } else if (deletions.get(id) === 0) {
        asked.removed.delete(id);
      }
    });
  };

  const letGo = (at: number, well: boolean) => {
    const [kept] = parked.splice(at, 1);
    const state = now();

    trace.push(`${well ? 'let' : 'refuse'} ${kept!.what}`);

    if (kept!.what === 'first read') {
      xRead[well ? 'well' : 'failed'] = true;
      const open = state.session;

      if (state.isBusy) {
        met.readInAnAction += 1;
      }

      if (state.leaveQuestion !== null) {
        met.readUnderTheQuestion += 1;
      }

      if (down) {
        met.readUnderThePointer += 1;
      }

      if (left > 0) {
        met.leftWhileRead += 1;
      }

      if (open !== null && well) {
        met.readOverAnotherSchema += 1;
      }

      if (open !== null && !well) {
        met.failedOverAnother += 1;
      }

      if (open !== null && well && open.persistence.hasUnsavedChanges()) {
        met.readOverAnEdit += 1;
      }

      if (state.isLoading && !state.isBusy && !well) {
        met.failedAlone += 1;
      }
    } else if (!well && kept!.what === `read ${DIR}/${CONTRACTS_PATH_X.file}`) {
      xFailedForUser += 1;
    }

    kept!.end(well);
  };

  const act = async () => {
    const { session: current, isBusy: busy, isLoading: loading, leaveQuestion } = now();

    if (leaveQuestion !== null && random() < 0.6) {
      const answer = (['save', 'discard', 'cancel'] as const)[pick(3)]!;

      trace.push(answer);

      if (answer === 'discard') {
        met.discarded += 1;
        // when the way out does not happen after all, the schema stays open and must still show its edits
        discarded.add(current!);
      }

      session.answerLeave(answer);

      return;
    }

    count += 1;

    switch (pick(15)) {
      case 0:
      case 1:
      case 2: {
        const id = some();

        if (id === undefined) {
          return;
        }

        trace.push(`select ${id}`);
        begin();
        asked.chosen.add(id);

        if (id === CONTRACTS_PATH_X.id && loading) {
          met.clickedWhileAwaited += 1;
        }

        if (now().isBusy && now().leaveQuestion === null) {
          waiting = id;
        }

        // a row pressed while the way out still writes keeps the user in the project
        if (now().isBusy && now().leaveQuestion === null && !removed.has(id)) {
          if (leaving) {
            met.wayOutCalledOff += 1;
          }

          leaving = false;
        }

        session.select(id);

        return;
      }

      case 3: {
        trace.push('create');
        const runs = idle();

        begin();

        // the end of the last confirmed one may be told a few turns after the queue is free again
        if (!now().isBusy && now().leaveQuestion === null) {
          asked.created = true;
        }

        const done = track(session.create(`Z${count}`));

        thenTheClick(runs, done);

        return;
      }

      case 4:
      case 5: {
        const id = some();

        if (id === undefined) {
          return;
        }

        // the press on another place takes the focus from the name field and begins the write in the same task
        if (!down && random() < 0.5) {
          pointer('pointerdown');
          down = true;
        }

        trace.push(`rename ${id}${down ? ' pressed' : ''}`);
        const queued = inTurn();
        const runs = !now().isBusy && behind === 0;

        begin();
        const done = track(session.rename(id, `R${count}`));

        if (queued) {
          met.renamedBehindAnAction += 1;
          takesItsTurn(`the renaming of ${id}`, done);
        }

        thenTheClick(runs, done);

        return;
      }

      case 6: {
        const id = some();

        if (id === undefined) {
          return;
        }

        trace.push(`remove ${id}`);
        remove(id);

        return;
      }

      case 7:
      case 8:
      case 9: {
        // the sheet is inert while an operation runs or a question is open
        if (current === null || busy || leaveQuestion !== null || left > 0) {
          return;
        }

        const name = `E${count}`;

        trace.push(`edit ${name} in ${current.schemaId}`);
        const done = current.store.getState().dispatch({
          type: 'addNode',
          args: { id: `n_${name}`, type: 'service', name, position: { x: 0, y: 0 } },
        } as EditorCommand);

        if (done.ok) {
          edits.push({ name, of: current });
        }

        return;
      }

      case 10:
        if (down) {
          trace.push('release');
          down = false;
          pointer('pointerup');
        }

        return;
      case 11:
        if (random() < 0.5) {
          trace.push('close the notice');
          session.report(null);
        } else {
          trace.push('window');
          const alone =
            idle() && current === null && parked.every((kept) => kept.what === 'first read');
          let closed = false;

          void track(session.unsavedWork.flush()).then(() => {
            closed = true;
          });

          if (!alone || parked.length === 0) {
            return;
          }

          met.windowWhileRead += 1;
          await calm(8);
          check(closed, 'the window waits for the first read');
        }

        return;
      case 13:
        trace.push('begin');

        if (leaving && busy) {
          met.wayOutCalledOff += 1;
        }

        leaving = false;
        somethingBegun();

        return;
      case 12:
        trace.push('time');
        vi.advanceTimersByTime(1000);

        return;
      default:
        if (random() < 0.4) {
          trace.push('leave');
          begin();
          waiting = null;

          if (now().leaveQuestion === null) {
            leaving = true;
          }

          session.leave();
        } else if (current !== null) {
          void track(current.persistence.save());
        }
    }
  };

  if (!settings.autosave) {
    met.autosaveOff += 1;
  }

  session.start();

  if (strict) {
    met.strictMode += 1;
    session.dispose();
    session.start();
  }

  await calm(4);
  expect(xRead.left, say('X is being read')).toBe(0);
  const xEndsAt = pick(STEPS + 4);

  for (let step = 0; step < STEPS && left === 0; step += 1) {
    const at = parked.findIndex((kept) => kept.what === 'first read');
    const underQuestion = now().leaveQuestion !== null && random() < 0.5;

    if (at >= 0 && (step >= xEndsAt || underQuestion)) {
      letGo(at, random() < 0.75);
    }

    await act();

    // now and then nothing has a chance to run between two actions
    if (random() < 0.7) {
      await calm(1 + pick(5));
    }

    const others = parked
      .map((kept, i) => [kept.what, i] as const)
      .filter(([fourthId]) => fourthId !== 'first read');

    if (others.length > 0 && random() < 0.5) {
      letGo(others[pick(others.length)]![1], random() < 0.85);
    }
  }

  // nothing is kept or refused any more
  chaos = false;

  if (down) {
    pointer('pointerup');
  }

  for (let i = 0; i < 30; i += 1) {
    while (parked.length > 0) {
      letGo(pick(parked.length), random() < 0.85);
    }

    if (now().leaveQuestion !== null) {
      session.answerLeave('cancel');
    }

    await calm(8);

    if (parked.length === 0 && pending.size === 0 && !now().isBusy) {
      break;
    }
  }

  await calm(20);

  expect(problems[0], problems[0]).toBeUndefined();
  expect(
    { pending: pending.size, busy: now().isBusy, loading: now().isLoading, parked: parked.length },
    say('something never ended'),
  ).toEqual({ pending: 0, busy: false, loading: false, parked: 0 });
  // a deletion that was carried out stays carried out
  const listedDeleted = now().project.manifest.schemas.filter((listedEntry) =>
    removed.has(listedEntry.id),
  );

  expect(listedDeleted, say('a deleted schema is still in the list')).toEqual([]);

  // X that was read opens when nothing else ever did and it is still in the list
  if (!everOpened && left === 0 && !removed.has(CONTRACTS_PATH_X.id)) {
    expect(xRead.failed, say('X was read and nothing is open')).toBe(true);
  }

  // X is read by itself once; more only for an opening of it asked by the user, well or not
  const reads = disk.readsOf('/x.json');

  if (reads > starts) {
    met.readAgain += 1;
  }

  expect(reads, say('the reads of X')).toBe(starts + xByUser + xFailedForUser);

  // every edit is in the window, or on the disk, or was given up
  const current = now().session;

  if (left > 0) {
    session.dispose();
  }

  await calm(20);

  for (const { name, of } of edits) {
    if (removed.has(of.schemaId)) {
      continue;
    }

    if (of === current) {
      const shown = of.store.getState().schema.nodes.some((node) => node.name === name);

      expect(shown, say(`the edit ${name} is gone from the open ${of.schemaId}`)).toBe(true);

      if (left === 0) {
        continue;
      }
    }

    const entry = now().project.manifest.schemas.find(
      (listedEntry) => listedEntry.id === of.schemaId,
    );
    const onDisk = entry !== undefined && (await files.nodes(entry.file)).includes(name);

    expect(onDisk || discarded.has(of), say(`the edit ${name} of ${of.schemaId} is gone`)).toBe(
      true,
    );
  }

  expect(left, say('left more than once')).toBeLessThanOrEqual(1);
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

// SSD-960: two runs outside the set above where a rule is met that its seeds hardly ever meet
it.each([
  [501_244, 'clickedADeleted'],
  [900_943, 'deletedUnderTheQuestionBehind'],
] as const)('the run %i, kept for what it meets: %s', async (seed, what) => {
  const before = rare[what];

  await run(seed);
  expect(rare[what], what).toBeGreaterThan(before);
});
