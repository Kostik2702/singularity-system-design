// One window over one project: its operations with the other program around them, and the cut of a failing run.
import { isContractsPath } from '@/storage/testing/paths';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { Meddler, type Event } from '@tests/storage/stale-project/meddler';
import {
  SCHEMA_D,
  Tap,
  Window,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  makeWorld,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { type Kind, type Step, outside } from './acts';
import { judge } from './answer-checks';
import { type Said, type Counts, contentOf, isBackup, last } from './view';

/** One window over one project, with what the session of the window remembers. */
interface Session {
  world: World;
  meddler: Meddler;
  one: Window;
  own: Set<string>;
  /** The two contents a window knows: the last confirmed and the last one that got no answer. */
  confirmed: string;
  attempted: string | undefined;
  counts: Counts;
}

async function startSession(counts: Counts): Promise<Session> {
  const inner = new MemoryStorage();

  await inner.mkdir('/work');
  const world = await makeWorld(inner, '/work', [SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
  const { project } = await world.open();
  const meddler = new Meddler(inner, world.dir);
  const one = new Window(new Tap(meddler), project);

  await one.enter(inner);

  const confirmed = documentOf('');

  return { world, meddler, one, own: new Set(), confirmed, attempted: undefined, counts };
}

/** What the contracts file of X holds after the window wrote the path `/m<i>`; '': as it was made. */
function documentOf(path: string): string {
  return contentOf(toJsonText(contractsOf(SCHEMA_X.id, path || undefined)));
}

/** The other program before the operation and, armed, inside it. */
async function meddle({ world, meddler, one }: Session, step: Step): Promise<number> {
  meddler.arm([], []);

  const { between } = step;

  if (between !== undefined) {
    await meddler.outside(() => outside(world, between, one));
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

async function write({ one }: Session, kind: Kind, i: number): Promise<unknown> {
  switch (kind) {
    case 'contracts':
      return one.contracts(SCHEMA_X.id, `/m${i}`);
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

function isOfContractsFile({ who, path }: Event): boolean {
  return who === 'window' && isContractsPath(path) && !isBackup(path);
}

/** A refusal that leaves the file of the window in doubt: the runs have to meet it often. */
function isDoubtful(otherSaid: Said): boolean {
  if (otherSaid.ok || (otherSaid.isWritten && !otherSaid.isRepeated)) {
    return false;
  }

  const isMismatch = ['schema_mismatch', 'contracts_path_conflict'].includes(otherSaid.error!.code);

  return isMismatch || otherSaid.isRepeated === true;
}

// A refused repeat confirms nothing: the file may have moved, and either content lie there.
// "Start over" is left out: its answer makes the empty file the base even then
function isConfirming({ kind }: Step, otherSaid: Said): boolean {
  if (otherSaid.ok) {
    return true;
  }

  const isUnconfirmed = kind === 'contracts' && otherSaid.isRepeated === true;

  return !isUnconfirmed && otherSaid.isWritten === true;
}

/** What the window knows after a write of its contracts, by the events and the answer alone. */
function follow(session: Session, step: Step, { otherSaid, events, sent }: Done): void {
  const calls = events.filter(isOfContractsFile);
  const writes = calls.filter((event) => event.op === 'writeText');
  const landed = last(writes.filter((event) => !event.hasFailed));
  const isAnswered = isConfirming(step, otherSaid);

  if (landed !== undefined && isAnswered) {
    session.confirmed = contentOf(landed.after ?? '');
    session.attempted = undefined;

    return;
  }

  if (step.kind !== 'contracts') {
    return;
  }

  if (writes.length > 0) {
    session.attempted = sent;

    return;
  }

  // The last attempt, found on the disk, has landed
  const { attempted } = session;
  const isFound = calls.some(
    (event) => event.op === 'readBytes' && contentOf(event.before ?? '') === attempted,
  );

  if (attempted !== undefined && isFound) {
    session.confirmed = attempted;
    session.attempted = undefined;
  }
}

function knownIn({ confirmed, attempted }: Session, sent: string | undefined): Set<string> {
  return new Set([confirmed, attempted, sent].filter((content) => content !== undefined));
}

interface Done {
  otherSaid: Said;
  events: readonly Event[];
  /** The document a write of contracts sends. */
  sent: string | undefined;
}

/** One operation of the run; what is wrong with it, or null. */
async function take(session: Session, step: Step, i: number): Promise<string | null> {
  const { world, meddler, own, counts } = session;
  const from = await meddle(session, step);
  const { otherSaid, created } = await operate(session, step.kind, i);
  const events = meddler.events.slice(from);
  const sent = step.kind === 'contracts' ? documentOf(`/m${i}`) : undefined;

  for (const event of events) {
    if (event.who === 'window' && event.op === 'writeText') {
      own.add(event.after!);
    }
  }

  const wrong = judge({
    world,
    kind: step.kind,
    otherSaid,
    events,
    own,
    files: await meddler.files(),
    known: knownIn(session, sent),
    history: meddler.events,
    created,
    counts,
  });

  if (wrong !== null) {
    return `step ${i} (${step.kind}, ${JSON.stringify(otherSaid)}): ${wrong}`;
  }

  tally(session, step, { otherSaid, events, sent });

  return null;
}

/** Counts the step that kept the rules, and takes into the session what its writes made known. */
function tally(session: Session, step: Step, done: Done): void {
  const { counts } = session;

  counts[step.kind] = (counts[step.kind] ?? 0) + 1;

  if (step.kind === 'contracts' || step.kind === 'start over') {
    follow(session, step, done);
  }

  if (step.kind === 'contracts' && isDoubtful(done.otherSaid)) {
    counts['in doubt'] = (counts['in doubt'] ?? 0) + 1;
  }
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
