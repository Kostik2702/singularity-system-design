// Properties of the operations on random sequences from an own generator.
import { enablePatches } from 'immer';
import { describe, expect, it } from 'vitest';
import { ModelError } from '@/model/ops/errors';
import { run, rejects } from './op-runs';
import {
  payGraph,
  type World,
  type Step,
  type Result,
  startWorld,
  nextStep,
} from './random-operations/builders';
import {
  groupHolding,
  expectInScope,
  expectGroups,
  expectNoSplit,
  expectIndexInSync,
} from './random-operations/expectations';

enablePatches();

/** A step the model refuses with ModelError must leave the document alone; any other error fails the test. */
function applyStep(world: World, { op, args }: Step): Result | null {
  try {
    return run(op, { doc: world.doc, graph: payGraph }, args);
  } catch (error) {
    if (!(error instanceof ModelError)) {
      throw error;
    }

    rejects(op, { doc: world.doc, graph: payGraph, args }, error.code);

    return null;
  }
}

function playStep(world: World): void {
  const step = nextStep(world);
  // Taken before the step, for the no-split check of shared edits
  const before = groupHolding(world.doc, step.target);
  const result = applyStep(world, step);

  if (result === null) {
    world.stats.rejected++;

    return;
  }

  world.stats.ok++;
  world.stats.byOp[step.kind] = (world.stats.byOp[step.kind] ?? 0) + 1;
  expectInScope(world, { step, result, before });
  expectGroups(result.next, world.stats);
  expectNoSplit(world, { step, result, before });
  world.schema = expectIndexInSync(world.schema, result);
  world.doc = result.next;
}

// The last test adds up what the seeds did, so the order inside this block is fixed
describe(
  'H properties on random sequences (own generator), CT-T2 criterion 5',
  { shuffle: false },
  () => {
    let blankSplitTotal = 0;

    for (const seed of [1, 7, 4242]) {
      it(`seed ${seed}: 1000 operations — groups, equal copies, no split, index, undo bytes, redo`, () => {
        const world = startWorld(seed);

        for (let step = 0; step < 1000; step++) {
          playStep(world);
        }

        expect(world.stats.ok).toBeGreaterThan(500);
        expect(world.stats.maxGroup).toBeGreaterThanOrEqual(3);
        expect(world.stats.splitChecked).toBeGreaterThan(8);
        expect(world.stats.scopeChecked).toBeGreaterThan(100);
        blankSplitTotal += world.stats.blankSplit;
      });
    }

    it('control (recheck 1): clearing the name of a group was exercised by the 3 seeds', () => {
      expect(blankSplitTotal).toBeGreaterThan(0);
    });
  },
);
