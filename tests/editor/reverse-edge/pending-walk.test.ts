// No step of the contracts is in the history while a reversal waits for the document, so undo in the contracts view has
// nothing to take then. Random walks over the session of a project with fixed seeds.
import { expect, it } from 'vitest';
import { ACTIONS } from './pending-walk/actions';
import { check, drain } from './pending-walk/checks';
import { startWalk, tick } from './pending-walk/session';
import type { Situations, Walk } from './pending-walk/session';

// Far above any real load of the lazy chunk, and under the limit of the test: a wait that never ends says so
const WAIT_LIMIT_MS = 15_000;

async function within(event: Promise<void>, what: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what}: not within ${WAIT_LIMIT_MS} ms`)),
      WAIT_LIMIT_MS,
    );
  });

  try {
    await Promise.race([event, late]);
  } finally {
    clearTimeout(timer);
  }
}

const seen: Situations = {
  waits: 0,
  waitsWithHistory: 0,
  leavesWithSteps: 0,
  released: 0,
  blocked: 0,
  startOvers: 0,
  savedWithSteps: 0,
  redoSteps: 0,
  ready: 0,
  nulls: 0,
  writeFails: 0,
  drains: 0,
};

async function takeStep(current: Walk) {
  const [name, action] = ACTIONS[Math.floor(current.random() * ACTIONS.length)]!;

  current.trace.push(name);
  await action(current);

  if (current.random() < 0.6) {
    await tick();
  } else {
    await Promise.resolve();
  }

  if (current.random() < 0.6) {
    await tick();
    await tick();
  }

  // Looked at where the user could press a key: between tasks
  await tick();
  check(current);

  if (current.random() < 0.1 && !current.isPending) {
    drain(current);
  }
}

async function walk(seed: number) {
  const current = await startWalk(seed, seen);

  for (let i = 0; i < 60; i += 1) {
    await takeStep(current);
  }

  current.held?.release();
  // The first load of the lazy chunk of the contracts is real I/O of the runner: no number of ticks bounds it
  await within(current.waitOver, `seed ${seed}: the wait ended`);

  for (let i = 0; i < 10; i += 1) {
    await tick();
  }

  expect(current.isPending, `seed ${seed}: the wait ended`).toBe(false);
  check(current);
  drain(current);
  current.storage.clearFailures();
  current.ctl.dispose();
}

it('session of a project, 400 random walks: no step of the contracts is in the history while a reversal waits', async () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    await walk(seed);
  }

  // The walks did meet every situation the claim is about
  for (const [key, value] of Object.entries(seen)) {
    if (key !== 'nulls') {
      expect(value, key).toBeGreaterThan(0);
    }
  }
}, 60_000);
