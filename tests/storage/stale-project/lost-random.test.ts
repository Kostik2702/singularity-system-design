// @vitest-environment node
// Random runs: one window works while another program changes the entry and the two files of X before any call, and any
// call may fail. Events alone judge it (`Meddler`); a failing run is cut down.
import { expect, it } from 'vitest';
import { seededRandom } from '@/model/fixtures-random';
import { draw } from './lost-random/acts';
import { run, shorten } from './lost-random/session';
import type { Counts } from './lost-random/view';

const RUNS = Number(process.env.ACC_RUNS ?? 4000);

it(`${RUNS} random runs keep every rule`, async () => {
  const random = seededRandom(Number(process.env.ACC_SEED ?? 20261225));
  const counts: Counts = {};

  for (let index = 0; index < RUNS; index += 1) {
    const steps = Array.from({ length: 7 }, () => draw(random));

    const wrong = await run(steps, counts);

    if (wrong !== null) {
      const { steps: short, why } = await shorten(steps);

      expect.fail(`run ${index}: ${why}\n${JSON.stringify(short, null, 1)}`);
    }
  }

  if (process.env.ACC_COUNTS) {
    expect.fail(JSON.stringify(counts, null, 1));
  }

  // The runs reached what they are for
  for (const [key, least] of [
    ['saved by the repeat', 100],
    ['X came back', 1000],
    ['copied', 5],
    ['in doubt', 300],
    ['repeat refused: io', 10],
    ['repeat refused: written true', 30],
    ['repeat refused: written false', 30],
    ['repeat refused: schema_mismatch', 30],
    ['repeat refused: newer_version', 10],
    ['the check could not be read', 3],
    ['lost, saved', 100],
    ['written beside a schema that is gone', 20],
    ['lost, refused', 300],
    ['x.json was put under a whole entry', 100],
    ['x.json was put, and refused', 20],
  ] as const) {
    expect(counts[key] ?? 0, key).toBeGreaterThanOrEqual(least);
  }
}, 120_000);
