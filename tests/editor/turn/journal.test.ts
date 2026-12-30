// The calls of the storage in runs where every action has ended before the next one; a double click on a row is one
// action. OUT=<file> writes the journal, so that two builds may be compared line by line.
import { appendFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { calm, four } from './support';

const RUNS = Number(process.env.RUNS ?? 40);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

function dice(seed: number) {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

type World = Awaited<ReturnType<typeof four>>;

interface Run {
  random: () => number;
  world: World;
  out: string[];
  /** Ids are made at random: a name in their place, so that two runs may be compared. */
  ids: Map<string, string>;
}

interface Turn {
  step: number;
  id: string | undefined;
  act: number;
}

function pick(run: Run, count: number) {
  return Math.floor(run.random() * count);
}

function plain(run: Run, text: string) {
  let named = text;

  for (const [id, name] of run.ids) {
    named = named.replaceAll(id, name);
  }

  return named;
}

async function startRun(seed: number): Promise<Run> {
  const random = dice(seed);
  const world = await four({ autosave: random() < 0.6 });
  const out: string[] = [];

  world.disk.before = (op, path, stage) => {
    if (stage === 'call' && op !== 'exists' && random() < 0.05) {
      out.push(`refuse ${op} ${path}`);

      throw new StorageError('io', 'refused', { path });
    }
  };

  return { random, world, out, ids: new Map() };
}

function answerQuestion(run: Run) {
  const answer = (['save', 'discard', 'cancel'] as const)[pick(run, 3)]!;

  run.world.session.answerLeave(answer);

  return `answer ${answer}`;
}

function selectRow(run: Run, id: string) {
  run.world.session.select(id);

  if (run.random() < 0.4) {
    run.world.session.select(id);

    return 'double click';
  }

  return 'select';
}

/** An action of the list of schemas; `null` when the number is of another kind. */
function actOnList(run: Run, { step, id, act }: Turn) {
  const { world } = run;

  if (act < 3 && id) {
    return selectRow(run, id);
  }

  if (act < 5 && id) {
    void world.session.rename(id, `N${step}`);

    return 'rename';
  }

  if (act === 5 && id) {
    const what = id === world.open() ? 'remove the open one' : 'remove another';

    void world.session.remove(id);

    return what;
  }

  if (act === 6) {
    void world.session.create(`Z${step}`);

    return 'create';
  }

  return null;
}

/** An action on the open schema or on the way out; `null` when nothing is done. */
function actOnSheet(run: Run, { step, act }: Turn) {
  const { world } = run;

  if (act < 9 && world.now().session !== null) {
    world.edit(`M${step}`);

    return 'edit';
  }

  if (act === 9 && world.now().session !== null) {
    void world.session.unsavedWork.save();

    return 'save';
  }

  if (act === 10 && run.random() < 0.4) {
    world.session.leave();

    return 'leave';
  }

  return null;
}

/** Ids of the schemas and whatever was done, as one line of the journal. */
function writeDown(run: Run, what: string, { step, from }: { step: number; from: number }) {
  const { world } = run;

  for (const entry of world.now().project.manifest.schemas) {
    run.ids.set(entry.id, `<${step}:${entry.name}>`);
  }

  const now = world.now();
  const calls = world.disk.log
    .slice(from)
    .map((call) => `${call.op} ${call.path}`)
    .join('; ');

  run.out.push(
    `${what}: ${calls} => open ${world.nameOf(world.open() ?? '')}, notice ${now.notice?.kind ?? '-'}, question ${now.leaveQuestion !== null}, left ${world.onLeave.mock.calls.length}, busy ${now.isBusy}`,
  );
}

async function takeStep(run: Run, step: number, kinds: Map<string, number>) {
  const { world } = run;
  const rows = world.now().project.manifest.schemas.map((entry) => entry.id);
  const id = rows[pick(run, rows.length)];
  const from = world.disk.log.length;
  const turn = { step, id, act: pick(run, 11) };
  const isAsked = world.now().leaveQuestion !== null;
  const what = isAsked ? answerQuestion(run) : (actOnList(run, turn) ?? actOnSheet(run, turn));

  if (what === null) {
    return;
  }

  await calm();
  kinds.set(what, (kinds.get(what) ?? 0) + 1);
  writeDown(run, what, { step, from });
}

async function playRun(seed: number, kinds: Map<string, number>) {
  const run = await startRun(seed);
  const { world } = run;

  for (let step = 0; step < 14 && world.onLeave.mock.calls.length === 0; step += 1) {
    await takeStep(run, step, kinds);
  }

  if (process.env.OUT) {
    appendFileSync(process.env.OUT, `# ${seed}\n${plain(run, run.out.join('\n'))}\n`);
  }

  expect(world.now().isBusy).toBe(false);
  world.session.dispose();
}

it(`${RUNS} runs, one action at a time`, { timeout: 600_000 }, async () => {
  const kinds = new Map<string, number>();

  for (let seed = 1; seed <= RUNS; seed += 1) {
    await playRun(seed, kinds);
  }

  for (const what of [
    'select',
    'double click',
    'rename',
    'remove another',
    'remove the open one',
    'create',
    'edit',
    'leave',
  ]) {
    expect(kinds.get(what) ?? 0, what).toBeGreaterThan(0);
  }
});
