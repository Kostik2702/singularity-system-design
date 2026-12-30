// @vitest-environment node
// A random run step by step, over many seeds; a failing one is cut down to the actions that still fail it.
import { expect } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { openProject } from '@/storage/projects';
import { FIRST_DAY } from '@/storage/testing/clock';
import { seededRandom } from '@/model/fixtures-random';
import { Tap, memoryWorld } from '@tests/storage/stale-project/support';
import {
  SEED,
  type Kind,
  type Action,
  draw,
  type Stats,
  type Theirs,
  addCount,
  type Run,
} from './actions';
import { isOfAnotherProgram, outside } from './other-program';
import { type Seen, reopen, windowStep } from './window-steps';

async function step(run: Run, action: Action, i: number): Promise<string | null | undefined> {
  const before = await run.world.snap();

  if (isOfAnotherProgram(action.kind)) {
    const isDone = await outside(run, action);

    if (isDone && run.stats) {
      addCount(run.stats.done, action.kind);
    }

    return undefined;
  }

  const one = run.ones[action.who]!;
  const known = run.bases[action.who]!;

  if (action.kind === 'reopen') {
    await reopen(run, one, known);

    return undefined;
  }

  const list = one.project.manifest.schemas;
  const id = list[action.which % Math.max(list.length, 1)]?.id;

  if (id === undefined && action.kind !== 'create') {
    return undefined;
  }

  const seen: Seen = { before, isMet: false };

  return windowStep(run, { action, one, known, id, mark: `m${i}`, seen }, i);
}

async function startRun(windows: number, stats: Stats | undefined): Promise<Run> {
  const world = await memoryWorld([
    { id: 'sch_x', name: 'x', file: 'schemas/x.json' },
    { id: 'sch_z', name: 'y', file: 'schemas/y.json' },
  ]);
  const ones = await Promise.all(Array.from({ length: windows }, () => world.open()));
  const bases = ones.map(() => new Map<string, ContractsBase>());
  const theirs: Theirs = {
    root: { formatVersion: 1, id: 'prj_1', name: 'Proj', createdAt: FIRST_DAY },
  };

  return { world, ones, bases, removed: [], theirs, fresh: 0, stats };
}

/** One run over a fresh project; the first thing that is wrong, or null. */
async function run(
  actions: readonly Action[],
  windows: number,
  stats?: Stats,
): Promise<string | null> {
  const context = await startRun(windows, stats);

  for (const [i, action] of actions.entries()) {
    const verdict = await step(context, action, i);

    if (verdict !== undefined) {
      return verdict;
    }
  }

  // The project opens at the end, and every entry with a file loads
  const tap = new Tap(context.world.inner);
  const opened = await openProject(tap, context.world.dir);

  return opened.ok ? null : `the project does not open: ${opened.error.code}`;
}

/** Drops every chunk of `size` actions without which the run still fails. */
async function cut(actions: Action[], size: number, windows: number): Promise<Action[]> {
  let left = actions;

  for (let i = 0; i < left.length;) {
    const without = [...left.slice(0, i), ...left.slice(i + size)];
    const wrong = await run(without, windows);

    if (wrong === null) {
      i += size;
    } else {
      left = without;
    }
  }

  return left;
}

/** Cuts a failing run down: any action whose removal keeps it failing goes. */
async function shortest(actions: Action[], windows: number): Promise<string> {
  let left = actions;

  for (
    let size = Math.ceil(left.length / 2);
    size >= 1;
    size = size === 1 ? 0 : Math.ceil(size / 2)
  ) {
    left = await cut(left, size, windows);
  }

  const lines = left.map((action) => JSON.stringify(action));

  return `${await run(left, windows)}\n${lines.join('\n')}`;
}

function statsOf(): Stats {
  return {
    done: new Map(),
    refused: new Map(),
    namesakes: 0,
    lost: 0,
    repeats: 0,
    codes: new Map(),
    staleRoots: 0,
  };
}

interface Exploration {
  windows: number;
  runs: number;
  length: number;
  seed?: number;
  middle?: readonly Kind[];
}

export async function explore(
  kinds: readonly Kind[],
  { windows, runs, length, seed = SEED, middle = [] }: Exploration,
) {
  const random = seededRandom(seed);
  const stats = statsOf();

  for (let i = 0; i < runs; i += 1) {
    const actions = Array.from({ length }, () => {
      const action = draw(random, kinds, windows);

      if (middle.length === 0 || random() < 0.5) {
        return action;
      }

      const when = random() < 0.5 ? 'before' : 'after';
      const act = draw(random, middle, windows);

      return { ...action, mid: { act, when } } as Action;
    });

    const wrong = await run(actions, windows, stats);

    if (wrong !== null) {
      expect.fail(`run ${i} of seed ${seed}: ${await shortest(actions, windows)}`);
    }
  }

  return stats;
}
