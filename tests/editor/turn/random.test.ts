// Random runs over a slow or refusing disk: each confirmed action runs once, in order, or its failure is told; the
// latest way out goes last; no change is lost unasked; the sign goes with what called it off. RUNS=2000 runs long.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { edit, takeSteps } from './random/actions';
import { settleRun, expectEnd } from './random/ending';
import { nobody, type Met } from './random/sim';
import { startSim, watch } from './random/start';

const RUNS = Number(process.env.RUNS ?? 600);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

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

describe('random runs', () => {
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
