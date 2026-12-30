// The seeded run of the random suites of held writes: its dice, the parked calls of the disk and their release.
import { seededRandom } from '@/model/fixtures-random';
import { calm, type World } from '@tests/editor/held/support';

export const RUNS = 1500;
export const STEPS = 14;

/** What a run draws from its seed and writes down to be read after a failure. */
interface Dice {
  random: () => number;
  pick: (total: number) => number;
  trace: string[];
  say: (what: string) => string;
}

export function createDice(seed: number): Dice {
  const random = seededRandom(seed);
  const trace: string[] = [];

  return {
    random,
    pick: (total) => Math.floor(random() * total),
    trace,
    say: (what) => `seed ${seed}: ${what}\n${trace.join(' | ')}`,
  };
}

/** A run over one world: the disk calls that stand are let go in a random order. */
export interface Run extends Dice {
  world: World;
  idX: string;
  parked: (() => void)[];
  isChaos: boolean;
}

export function createRun(dice: Dice, world: World): Run {
  return { ...dice, world, idX: world.now().session!.schemaId, parked: [], isChaos: true };
}

export function park(run: Run): Promise<void> {
  return new Promise<void>((go) => run.parked.push(go));
}

export function releaseSome(run: Run, share: number) {
  while (run.parked.length > 0 && run.random() < share) {
    run.parked.splice(run.pick(run.parked.length), 1)[0]!();
  }
}

interface Drain {
  turns: number;
  isDone: () => boolean;
}

/** Lets every standing call go until the run has nothing left to do, 60 rounds at most. */
export async function drain(run: Run, { turns, isDone }: Drain) {
  for (let i = 0; i < 60; i += 1) {
    while (run.parked.length > 0) {
      run.parked.shift()!();
    }

    await calm(turns);

    if (isDone()) {
      break;
    }
  }

  await calm();
}

/** Records a broken rule: thrown inside a subscriber it would be swallowed. */
export function check(run: Run & { problems: string[] }, isTrue: boolean, what: string) {
  if (!isTrue) {
    run.problems.push(run.say(what));
  }
}

export async function namesInFileX(world: World): Promise<string[]> {
  const file = (await world.files.json('schemas/x.json')) as { nodes: { name: string }[] };

  return file.nodes.map((node) => node.name);
}

export function namesOnSheet(world: World): string[] {
  const { nodes } = world.now().session!.store.getState().schema;

  return Object.values(nodes).map((node) => node.name);
}

export function endHold(run: Run & { holds: (() => void)[] }) {
  run.trace.push('end');
  run.holds.shift()?.();
}

export const ANSWERS = ['save', 'discard', 'cancel'] as const;
