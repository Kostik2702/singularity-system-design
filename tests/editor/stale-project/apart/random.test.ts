// @vitest-environment node
// Random runs through the session: schemas are taken away and put back while the person works.
// A simple model of the disk before and after each step says how many windows «saved separately» each schema gets.
import { expect, it } from 'vitest';
import { seededRandom } from '@/model/fixtures-random';
import { finish } from './random/finish';
import { wrong } from './random/rules';
import { quiet, startRun } from './random/run';
import { step } from './random/step';
import { draw } from './random/steps';
import type { Step } from './random/steps';

async function run(steps: readonly Step[], autosave: boolean, counts: Record<string, number>) {
  const current = await startRun(autosave, counts);

  await quiet(current);

  for (const [i, one] of steps.entries()) {
    await step(current, one);
    const why = await wrong(current);

    if (why !== null) {
      return `step ${i} (${one.kind}): ${why}`;
    }
  }

  const whyEnd = await finish(current);

  if (whyEnd !== null) {
    return whyEnd;
  }

  counts['windows'] = (counts['windows'] ?? 0) + current.shown.length;

  return null;
}

const RUNS = Number(process.env.ACC_RUNS ?? 2000);
const SEED = Number(process.env.ACC_SEED ?? 835);

it(
  `${RUNS} random runs of 40 steps lose no schema, no edit and no message`,
  { timeout: 600_000 },
  async () => {
    const random = seededRandom(SEED);
    const counts: Record<string, number> = {};

    for (let index = 0; index < RUNS; index += 1) {
      const autosave = random() < 0.5;
      let steps = Array.from({ length: 40 }, () => draw(random));
      let why = await run(steps, autosave, counts);

      if (why === null) {
        continue;
      }

      for (let i = 0; i < steps.length;) {
        const shorter = steps.toSpliced(i, 1);
        const again = await run(shorter, autosave, {});

        if (again === null) {
          i += 1;
        } else {
          [steps, why] = [shorter, again];
        }
      }

      expect.fail(
        `seed ${SEED}, run ${index}, autosave ${autosave}: ${why}\n${steps.map((step) => `${step.kind} ${step.at}`).join('\n')}`,
      );
    }

    if (process.env.ACC_COUNTS) {
      console.log(JSON.stringify(counts));
    }

    for (const [key, least] of [
      ['windows', RUNS / 4],
      ['merged', RUNS / 500],
      ['returned by a repeat', RUNS / 50],
      ['the button pressed', RUNS / 20],
      ['taken away while it waited', RUNS / 100],
      ['pressed over a sheet that lies there', RUNS / 100],
    ] as const) {
      expect(counts[key] ?? 0, key).toBeGreaterThanOrEqual(least);
    }
  },
);
