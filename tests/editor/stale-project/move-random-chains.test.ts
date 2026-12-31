// @vitest-environment node
// Two chains that the random runs found, step by step: they stay whatever the runs draw.
import { afterEach, expect, it, vi } from 'vitest';
import { type Counts, REFUSED_CONTRACTS } from './move-random/counts';
import type { Step } from './move-random/draw';
import { run } from './move-random/run';

afterEach(() => vi.useRealTimers());

const plain = { mid: [], failures: [], answer: 'save' } as const;

function step(kind: Step['kind'], more: Partial<Step> = {}): Step {
  return { ...plain, mid: [], failures: [], kind, ...more };
}

/** The file of Z is put there between two actions; the reversal is refused over it and undone. */
const BETWEEN: readonly Step[] = [
  step('save', { between: 'the entry goes, C is of Z' }),
  step('rename Z', { between: 'the entry returns', hands: [{ callNumber: 2, act: 'reverse' }] }),
  step('undo'),
];

/** Newer contracts are put there inside the write of the sheet; the reversal is undone while its save is refused. */
const INSIDE: readonly Step[] = [
  step('sheet', {
    hands: [{ callNumber: 4, act: 'reverse' }],
    mid: [{ callNumber: 5, act: 'the entry goes, C is newer' }],
  }),
  step('save', { hands: [{ callNumber: 2, act: 'undo' }] }),
];

it.each([
  ['the contracts of Z, put between two actions', { steps: BETWEEN, isLying: false }],
  ['the contracts of Z, with an edge the sheet lacks', { steps: BETWEEN, isLying: true }],
  ['newer contracts, put inside a write', { steps: INSIDE, isLying: false }],
  ['newer contracts, with an edge the sheet lacks', { steps: INSIDE, isLying: true }],
])('an edit refused over them and undone is not "saved": %s', async (_name, { steps, isLying }) => {
  const counts: Counts = {};

  const why = await run(steps, { autosave: true, isLying }, counts);

  // Without a refusal the chain has gone another way and proves nothing
  expect({ why, hasRefusal: (counts[REFUSED_CONTRACTS] ?? 0) > 0 }).toEqual({
    why: null,
    hasRefusal: true,
  });
});
