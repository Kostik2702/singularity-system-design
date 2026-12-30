// @vitest-environment node
// What a run remembers over its stage.
import { CONTRACTS_PATH_X, edited } from '@tests/editor/stale-project/stage';
import type { Stage } from '@tests/editor/stale-project/stage';

export interface Run {
  stage: Stage;
  counts: Record<string, number>;
  /** How many contents the other program has made. */
  count: number;
  /** The files of the other program that must stay somewhere. */
  foreign: string[];
  title: string;
  x: number;
  isDoubted: boolean;
  /** The other program has acted within the running step. */
  isHit: boolean;
}

export async function startRun(counts: Record<string, number>): Promise<Run> {
  const stage: Stage = await edited();

  return {
    stage,
    counts,
    count: 0,
    foreign: [],
    title: 'loaded',
    x: 0,
    isDoubted: false,
    isHit: false,
  };
}

export function note(run: Run, key: string) {
  run.counts[key] = (run.counts[key] ?? 0) + 1;
}

export async function contractsNow(run: Run) {
  const isThere = await run.stage.world.has(CONTRACTS_PATH_X);

  return isThere ? run.stage.world.get(CONTRACTS_PATH_X) : null;
}
