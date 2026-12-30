// @vitest-environment node
// Random runs through the session while another program drops the entry of X and erases or replaces its contracts.
// A foreign file is never lost, the file of Z never changes, and "saved" means the disk has what is on screen.
import { expect, it } from 'vitest';
import { seededRandom } from '@/model/fixtures-random';
import { finish, play } from './lost-random-session/play';
import { startRun } from './lost-random-session/run';
import { draw } from './lost-random-session/steps';
import type { Step } from './lost-random-session/steps';

async function run(steps: readonly Step[], counts: Record<string, number>): Promise<string | null> {
  const current = await startRun(counts);

  for (const [i, step] of steps.entries()) {
    const why = await play(current, step, i);

    if (why !== null) {
      return why;
    }
  }

  return finish(current);
}

const RUNS = Number(process.env.ACC_RUNS ?? 150);

it(`${RUNS} random runs of the session keep every rule`, async () => {
  const random = seededRandom(Number(process.env.ACC_SEED ?? 798));
  const counts: Record<string, number> = {};

  for (let index = 0; index < RUNS; index += 1) {
    let steps = Array.from({ length: 6 }, () => draw(random));
    let why = await run(steps, counts);

    if (why === null) {
      continue;
    }

    for (let i = 0; i < steps.length;) {
      const shorter = steps.toSpliced(i, 1);
      const again = await run(shorter, {});

      if (again === null) {
        i += 1;
      } else {
        [steps, why] = [shorter, again];
      }
    }

    expect.fail(`run ${index}: ${why}\n${JSON.stringify(steps, null, 1)}`);
  }

  if (process.env.ACC_COUNTS) {
    expect.fail(JSON.stringify(counts, null, 1));
  }

  for (const [key, least] of [
    ['saved after the interference', 40],
    ['between', 20],
    ['refused: schema_mismatch', 20],
    ['refused: newer_version', 20],
    ['refused: io', 10],
  ] as const) {
    expect(counts[key] ?? 0, key).toBeGreaterThanOrEqual(least);
  }
}, 120_000);
