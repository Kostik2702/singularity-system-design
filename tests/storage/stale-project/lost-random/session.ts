// @vitest-environment node
// One window over one project: its operations with the other program around them, and the cut of a failing run.
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { Meddler } from '@tests/storage/stale-project/meddler';
import {
  SCHEMA_D,
  Tap,
  Window,
  SCHEMA_X,
  SCHEMA_Z,
  makeWorld,
} from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { type Kind, type Step, outside } from './acts';
import { judge } from './answer-checks';
import type { Said, Counts } from './view';

/** One window over one project, with what the session of the window remembers. */
interface Session {
  world: World;
  meddler: Meddler;
  one: Window;
  own: Set<string>;
  base: ContractsBase;
  isDoubted: boolean;
  counts: Counts;
}

async function startSession(counts: Counts): Promise<Session> {
  const inner = new MemoryStorage();

  await inner.mkdir('/work');
  const world = await makeWorld(inner, '/work', [SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
  const { project } = await world.open();
  const meddler = new Meddler(inner, world.dir);
  const one = new Window(new Tap(meddler), project);
  const base = one.ours(SCHEMA_X.id);

  return { world, meddler, one, own: new Set(), base, isDoubted: false, counts };
}

/** The other program before the operation and, armed, inside it. */
async function meddle({ world, meddler, one }: Session, step: Step): Promise<number> {
  meddler.arm([], []);

  if (step.between !== undefined) {
    await outside(world, step.between, one);
  }

  const from = meddler.events.length;

  meddler.arm(
    step.mid.map(
      ({ callNumber, act }) => [callNumber, () => outside(world, act, one)] as const,
    ) as never,
    step.failures,
  );

  return from;
}

interface Answer {
  otherSaid: Said;
  created?: string;
}

async function create({ one }: Session, i: number): Promise<Answer> {
  const made = await one.create(i % 2 === 0 ? 'x' : 'new');
  const created = made.ok ? made.value.schema.id : undefined;

  return { otherSaid: made as never, created };
}

async function write({ one, base }: Session, kind: Kind, i: number): Promise<unknown> {
  switch (kind) {
    case 'contracts':
      return one.contracts(SCHEMA_X.id, `/m${i}`, base);
    case 'start over':
      return one.startOver(SCHEMA_X.id);
    case 'save':
      return one.save(SCHEMA_X.id, `m${i}`);
    case 'save Z':
      return one.save(SCHEMA_Z.id, `m${i}`);
    case 'rename Z':
      return one.rename(SCHEMA_Z.id, `z${i}`);
    default:
      return one.drop(SCHEMA_D.id);
  }
}

async function operate(session: Session, kind: Kind, i: number): Promise<Answer> {
  if (kind === 'create') {
    return create(session, i);
  }

  return { otherSaid: (await write(session, kind, i)) as Said };
}

// `ours` after a write, `unsure` after a mismatch, a path given away or a refused repeat, even one that says "written"
function followContracts(session: Session, otherSaid: Said): void {
  const { one, counts } = session;

  if (otherSaid.ok || (otherSaid.isWritten && !otherSaid.isRepeated)) {
    session.base = one.ours(SCHEMA_X.id);
    session.isDoubted = false;

    return;
  }

  const isMismatch = ['schema_mismatch', 'contracts_path_conflict'].includes(otherSaid.error!.code);

  if (isMismatch || otherSaid.isRepeated) {
    session.base = { kind: 'unsure' };
    session.isDoubted = true;
    counts['in doubt'] = (counts['in doubt'] ?? 0) + 1;
  }
}

/** One operation of the run; what is wrong with it, or null. */
async function take(session: Session, step: Step, i: number): Promise<string | null> {
  const { world, meddler, own, counts } = session;
  const from = await meddle(session, step);
  const { otherSaid, created } = await operate(session, step.kind, i);
  const events = meddler.events.slice(from);

  for (const event of events) {
    if (event.who === 'window' && event.op === 'writeText') {
      own.add(event.after!);
    }
  }

  // "Start over" is not told what the window knows; its own first pass always reads
  const wrong = judge({
    world,
    kind: step.kind,
    otherSaid,
    events,
    own,
    files: await meddler.files(),
    isDoubted: step.kind === 'contracts' && session.isDoubted,
    created,
    counts,
  });

  if (wrong !== null) {
    return `step ${i} (${step.kind}, ${JSON.stringify(otherSaid)}): ${wrong}`;
  }

  counts[step.kind] = (counts[step.kind] ?? 0) + 1;

  if (step.kind === 'contracts') {
    followContracts(session, otherSaid);
  }

  return null;
}

export async function run(steps: readonly Step[], counts: Counts): Promise<string | null> {
  const session = await startSession(counts);

  for (const [i, step] of steps.entries()) {
    const wrong = await take(session, step, i);

    if (wrong !== null) {
      return wrong;
    }
  }

  return null;
}

/** The runs one step shorter than `best`, or with one thing less done to a step. */
function shorterThan(best: Step[]): Step[][] {
  return best.flatMap((step, i) => {
    const tries = [
      best.filter((_, index) => index !== i),
      ...step.mid.map((_, index) =>
        best.with(i, { ...step, mid: step.mid.filter((_, position) => position !== index) }),
      ),
    ];

    if (step.failures.length) {
      tries.push(best.with(i, { ...step, failures: [] }));
    }

    if (step.between) {
      tries.push(best.with(i, { ...step, between: undefined }));
    }

    return tries;
  });
}

async function firstFailing(tries: Step[][]): Promise<{ steps: Step[]; why: string } | null> {
  for (const steps of tries) {
    const why = await run(steps, {});

    if (why !== null) {
      return { steps, why };
    }
  }

  return null;
}

/** The same failure with as few steps and as little done to them as can be. */
export async function shorten(steps: Step[]): Promise<{ steps: Step[]; why: string }> {
  let best = { steps, why: (await run(steps, {}))! };

  for (let isChanged = true; isChanged;) {
    const next = await firstFailing(shorterThan(best.steps));

    isChanged = next !== null;
    best = next ?? best;
  }

  return best;
}
