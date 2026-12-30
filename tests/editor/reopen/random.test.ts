// @vitest-environment node
// Random runs where any disk call may be parked or refused: everything ends, no temporary file of a running write is
// deleted, and a final save has landed before an open gives its result or has been told of.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { openProject } from '@/storage/projects';
import { disturbanceOf, letGo } from './random/chaos';
import { finish } from './random/end';
import { act } from './random/person';
import { pick, say, startRun } from './random/run';
import type { Met } from './random/run';
import { mount } from './random/screen';
import { DIR, TempDisk, calm, ok } from './support';

const RUNS = 400;
const STEPS = 45;

/** How often the runs met what they are for: a run that never met it would prove nothing. */
const met: Met = {
  underWay: 0,
  failed: 0,
  landed: 0,
  inOperation: 0,
  twice: 0,
  autosaveOff: 0,
  left: 0,
};

beforeAll(async () => {
  // The lazy parts are loaded beforehand, so a run takes the same course every time
  await import('@/features/editor/screen/session-contracts');
  await import('@/storage/projects/contracts/contracts');
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function run(seed: number): Promise<void> {
  const current = await startRun(seed, met);
  const { disk } = current;

  disk.before = disturbanceOf(current);
  current.settings.autosave = current.random() < 0.75;
  await disk.inner.writeText(`${DIR}/schemas/.x.json.left.tmp`, 'left');
  mount(current, ok(await openProject(new TempDisk(disk.inner), DIR)));

  for (let step = 0; step < STEPS; step += 1) {
    act(current);

    // Now and then nothing has a chance to run between two actions
    if (current.random() < 0.7) {
      await calm(1 + pick(current, 4));
    }

    if (current.random() < 0.45) {
      letGo(current);
    }

    expect(disk.stolen, say(current, 'the temporary file of a running write was deleted')).toEqual(
      [],
    );
  }

  await finish(current);
}

it(`${RUNS} random runs`, async () => {
  for (let seed = 1; seed <= RUNS; seed += 1) {
    await run(seed);
  }

  // The runs met what they are for, many times each
  for (const [what, times] of Object.entries(met)) {
    expect(times, `${what}: ${JSON.stringify(met)}`).toBeGreaterThan(RUNS / 10);
  }
}, 240_000);
