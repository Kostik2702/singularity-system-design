// @vitest-environment node
// See docs/code/testing.md, "tests/editor/stale-project: random runs with an acting program".
import { afterEach, expect, it, vi } from 'vitest';
import { seededRandom } from '@/model/fixtures-random';
import {
  CHANGED_COPIED,
  EDITED_OVER,
  GIVEN_UP,
  LAGGING,
  LAG_LEFT,
  LAG_UNRECORDED,
  LAG_WAITS,
  type Counts,
  OUTLIVES,
  REFUSED_CONTRACTS,
  REFUSED_FOREIGN,
  REFUSED_NEWER,
  RETURNED_STAYS,
  TAKEN_FOR_OWN,
  UNSEEN,
  UNSEEN_CONTRACTS,
} from './move-random/counts';
import { draw, drawHands, drawRefusal, drawScene } from './move-random/draw';
import { run } from './move-random/run';
import { shorten } from './move-random/shorten';

afterEach(() => vi.useRealTimers());

const RUNS = Number(process.env.ACC_RUNS ?? 400);
const SEED = Number(process.env.ACC_SEED ?? 798);
/** More runs, each with `drawScene` in it; the ones before them are what they were. */
const SCENES = Math.ceil(RUNS / 4);
/** And after them the runs with `drawRefusal`, of a generator of their own. */
const REFUSALS = Math.ceil(RUNS / 5);
const ONLY = process.env.ACC_ONLY?.split(',').map(Number);
/** What the runs are for, and how often 400 of them reach it at the least; the rare ones once, however many runs. */
const REACHED: readonly (readonly [string, number, 'rare'?])[] = [
  ['X came back', 100],
  ['saved, X came back', 60],
  ['copied', 5],
  ['error', 60],
  ['left with a whole pair', 5],
  ['created, X came back whole', 2],
  ['X removed here', 20],
  ['to the end', 20],
  ['saved, what lay there stays', 5],
  ['saved, the contracts lie beside X', 200],
  ['unedited contracts wait', 9],
  [CHANGED_COPIED, 30],
  ['S is of another schema', 9],
  ['S is newer', 9],
  [REFUSED_FOREIGN, 11],
  [REFUSED_NEWER, 9],
  [REFUSED_CONTRACTS, 50],
  [`${OUTLIVES}: sheet`, 9],
  [`${OUTLIVES}: contracts`, 8],
  [RETURNED_STAYS, 10],
];
/** With contracts of an edge that no sheet has, on top of those above. */
const REACHED_LYING: typeof REACHED = [['a lying edge, copied', 400]];

/** With the user in the middle of an action, on top of those above. */
const REACHED_MEANWHILE: typeof REACHED = [
  [`${LAG_WAITS}: sheet`, 14],
  [`${LAG_WAITS}: contracts`, 18],
  [LAGGING, 1, 'rare'],
];

/** What the rules let through, and how often in 400 runs at the most. */
const LET_AT_MOST: readonly (readonly [string, number])[] = [
  [UNSEEN, 5],
  [UNSEEN_CONTRACTS, 10],
  [TAKEN_FOR_OWN, 2],
  [LAGGING, 15],
  [LAG_LEFT, 3],
  [LAG_UNRECORDED, 4],
  [EDITED_OVER, 20],
  [GIVEN_UP, 1],
];

/** The steps of a run by its number; the runs are drawn in order, played or not. */
function drawerOf(isMeanwhile: boolean) {
  const random = seededRandom(SEED);
  const randomHands = seededRandom(SEED + 1);
  const randomScenes = seededRandom(SEED + 2);
  const randomRefusals = seededRandom(SEED + 3);

  return (i: number) => {
    const steps = Array.from({ length: 9 }, () => draw(random));
    const autosave = random() < 0.4;

    if (isMeanwhile) {
      for (const step of steps) {
        step.hands = drawHands(randomHands);
      }
    }

    // Near the start: a run may end with any way out
    if (i >= RUNS && i < RUNS + SCENES) {
      steps.splice(Math.floor(randomScenes() * 2), 0, ...drawScene(randomScenes));
    }

    if (i >= RUNS + SCENES) {
      const refusal = drawRefusal(randomRefusals, { isMeanwhile, autosave });

      steps.splice(0, refusal.length, ...refusal);
    }

    return { steps, autosave };
  };
}

/** Every run of the seed, in the order of the generators; the failed ones, shortened. */
async function playAll({ isMeanwhile, isLying }: Plan, counts: Counts) {
  const drawRun = drawerOf(isMeanwhile);
  const failed: string[] = [];
  const most = process.env.ACC_ALL ? 40 : 1;

  for (let i = 0; i < RUNS + SCENES + REFUSALS && failed.length < most; i += 1) {
    const { steps, autosave } = drawRun(i);

    if (ONLY !== undefined && !ONLY.includes(i)) {
      continue;
    }

    const why = await run(steps, { autosave, isLying }, counts);

    if (why === null) {
      continue;
    }

    failed.push(`run ${i}: ${await shorten(steps, autosave, isLying)}`);
  }

  return failed;
}

interface Plan {
  isMeanwhile: boolean;
  isLying: boolean;
}

it.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  `${RUNS} random runs keep every rule, the user acts meanwhile: %s, contracts of an edge the sheet lacks: %s`,
  async (isMeanwhile, isLying) => {
    const counts: Counts = {};
    const failed = await playAll({ isMeanwhile, isLying }, counts);

    expect(failed).toEqual([]);

    if (process.env.ACC_COUNTS) {
      expect.fail(JSON.stringify(counts));
    }

    if (ONLY !== undefined) {
      return;
    }

    for (const [key, most] of LET_AT_MOST) {
      expect(counts[key] ?? 0, key).toBeLessThanOrEqual(Math.ceil((most * RUNS) / 400));
    }

    const reached = [REACHED, isLying ? REACHED_LYING : [], isMeanwhile ? REACHED_MEANWHILE : []];

    for (const [key, least, rare] of reached.flat()) {
      expect(counts[key] ?? 0, key).toBeGreaterThanOrEqual(
        rare ? least : Math.floor((least * RUNS) / 400),
      );
    }
  },
  900_000,
);
