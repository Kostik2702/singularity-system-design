// @vitest-environment node
// Random orders of edits, saves, entries, exits, changes of another program and refusals of the storage, checked by a
// journal of its own: a version the window did not know is never written over without a copy, what the window knows is
// never copied, and the bar says whether the copy has an entry written twice.
import { describe, expect, it } from 'vitest';
import { createRun } from './random/run';
import { nothingMet } from './random/met';
import type { Met } from './random/met';

const SEEDS = 600;
const STEPS = 24;
const PARTS = 6;

/** Fewer than these and the runs have proved nothing. */
const MET_AT_LEAST: Met = {
  copiedOver: 700,
  knownOver: 900,
  changedInSave: 1200,
  refusedByStorage: 1400,
  refusedByFile: 400,
  startedOver: 60,
  reversed: 600,
  putBack: 350,
  orphanCopied: 200,
  twiceCopied: 200,
  twiceEntered: 100,
  twiceTold: 200,
  unguarded: 100,
};

const total = nothingMet();
const NAMES = Object.keys(total) as (keyof Met)[];

describe('random orders', () => {
  it.each(Array.from({ length: PARTS }, (_, part) => part))(
    'part %s of the seeds',
    async (part) => {
      for (let seed = part; seed < SEEDS; seed += PARTS) {
        const run = await createRun(seed + 1);

        for (let step = 0; step < STEPS; step += 1) {
          await run.step();
        }

        await run.finish();
        expect(run.faults, `seed ${seed + 1}\n${run.story.join('\n')}`).toEqual([]);

        for (const name of NAMES) {
          total[name] += run.met[name];
        }
      }
    },
    120_000,
  );

  it('the runs met everything they are for', () => {
    const poor = NAMES.filter((name) => total[name] < MET_AT_LEAST[name]);

    expect(poor, JSON.stringify(total)).toEqual([]);
  });
});
