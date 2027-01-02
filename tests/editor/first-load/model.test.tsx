// Random runs of all the user can do while the first schema X is read; any read or write may be kept or refused.
// Only the user or the first opening of X changes the open schema, no edit is lost unasked, the wait never returns,
// a deleted schema never opens, X is read once by itself and once per ordinary opening, and everything ends.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { warmDeletionCode } from '@/features/editor/screen/testing/warm-deletion';
import { createSchema, deleteSchema, openProject } from '@/storage/projects';
import { putProject } from '@tests/editor/reopen/support';
import { seededRandom } from '@/model/fixtures-random';
import { DIR, CONTRACTS_PATH_Y, calm, folder, ok } from './support';
import { takeAction } from './model/actions';
import {
  startSession,
  endFirstRead,
  releaseSome,
  settle,
  expectAllEnded,
  expectDeletedGone,
  expectFirstSchemaRead,
  expectEditsKept,
} from './model/expectations';
import { disturbDisk, handleSnapshot } from './model/reads';
import { met, rare, ModelDisk, type Model, pick, say, check } from './model/screen-model';

const RUNS = 2000;
const STEPS = 22;

beforeAll(async () => {
  // The lazy parts are loaded beforehand, so a run takes the same course every time
  await import('@/features/editor/screen/session-contracts');
  await import('@/storage/projects/contracts/contracts');
});

beforeAll(warmDeletionCode);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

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
  const random = seededRandom(seed);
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

    // Now and then nothing has a chance to run between two actions
    if (model.random() < 0.7) {
      await calm(1 + pick(model, 5));
    }

    releaseSome(model);
  }

  // At once: a turn later the last release would still meet the refusals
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

  // The runs met what they are for, many times each
  for (const [what, times] of Object.entries(met)) {
    expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(RUNS / 100);
  }
}, 240_000);

// Two runs outside the set above, where a rule is met that its seeds hardly ever meet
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
