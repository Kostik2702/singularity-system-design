// @vitest-environment node
// What another program does to the entry of X in the middle of an operation, and once more in its repeat. Every pair is
// run and judged on the files, without the application.
import { describe, expect, it } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import {
  SCHEMA_Q,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  markOf,
  memoryWorld,
  schemaOf,
  toJsonText,
} from './support';
import type { RawEntry, Window, World } from './support';

type Snap = Record<string, string>;

function keysIn(content: string | undefined): { id?: string; schemaId?: string; name?: string } {
  try {
    return JSON.parse(content ?? '') as never;
  } catch {
    return {};
  }
}

function entriesIn(snap: Snap): RawEntry[] {
  return (JSON.parse(snap['project.json']!) as { schemas: RawEntry[] }).schemas;
}

const OPS = ['save', 'rename', 'contracts', 'start over'] as const;

type OpName = (typeof OPS)[number];

function run(one: Window, op: OpName) {
  if (op === 'save') {
    return one.save(SCHEMA_X.id, 'edit');
  }

  if (op === 'rename') {
    return one.rename(SCHEMA_X.id, 'New');
  }

  if (op === 'contracts') {
    return one.contracts(SCHEMA_X.id, '/edit');
  }

  return one.startOver(SCHEMA_X.id);
}

/** What the operation writes into the contracts file. */
const SENT: Partial<Record<OpName, string>> = {
  contracts: toJsonText(contractsOf(SCHEMA_X.id, '/edit')),
  'start over': toJsonText({ formatVersion: 1, schemaId: SCHEMA_X.id, edges: {} }),
};

function pairOf(file: string) {
  return [file, contractsFileOf(file)];
}

function point(world: World, id: string, file: string) {
  return world.edit((all) => all.map((entry) => (entry.id === id ? { ...entry, file } : entry)));
}

async function drop(world: World, file: string) {
  const isThere = await world.has(file);

  return isThere ? world.remove(file) : undefined;
}

async function mineIn(world: World) {
  return (await world.entries()).find((entry) => entry.id === SCHEMA_X.id);
}

async function textAt(world: World, file: string): Promise<string | null> {
  const isThere = await world.has(file);

  return isThere ? world.get(file) : null;
}

async function writeOrDrop(world: World, file: string, content: string | null): Promise<void> {
  if (content === null) {
    await drop(world, file);
  } else {
    await world.put(file, content);
  }
}

/** Every act leaves a project.json that is read, where no two entries share a file. `index` makes its names its own. */
const ACTS: Record<string, (world: World, index: number) => Promise<unknown>> = {
  'moves the files of X and corrects its path': async (world, index) => {
    const mine = await mineIn(world);

    if (mine === undefined) {
      return;
    }

    const to = pairOf(`schemas/moved${index}.json`);

    for (const [i, from] of pairOf(mine.file).entries()) {
      const isThere = await world.has(from);

      if (isThere) {
        await world.move(from, to[i]!);
      }
    }

    await point(world, SCHEMA_X.id, to[0]!);
  },
  'corrects the path of X, no file is there': (world, index) =>
    point(world, SCHEMA_X.id, `schemas/none${index}.json`),
  'corrects the path of X, not JSON is there': async (world, index) => {
    for (const file of pairOf(`schemas/bad${index}.json`)) {
      await world.put(file, '{oops');
    }

    await point(world, SCHEMA_X.id, `schemas/bad${index}.json`);
  },
  'corrects the path of X out of schemas/': (world, index) =>
    point(world, SCHEMA_X.id, `../out${index}.json`),
  'moves X, another schema gets its path': async (world, index) => {
    const mine = await mineIn(world);

    if (mine === undefined) {
      return;
    }

    const was = pairOf(mine.file);

    await ACTS['moves the files of X and corrects its path']!(world, index);
    await world.put(was[0]!, toJsonText(schemaOf(SCHEMA_Q.id, 'q')));
    await world.put(was[1]!, toJsonText(contractsOf(SCHEMA_Q.id)));
    await world.edit((all) => [
      ...all.filter((entry) => entry.id !== SCHEMA_Q.id),
      { id: SCHEMA_Q.id, file: was[0]!, name: 'q' },
    ]);
  },
  'swaps X and Z': async (world) => {
    const mine = await mineIn(world);
    const other = (await world.entries()).find((entry) => entry.id === SCHEMA_Z.id)!;

    if (mine === undefined) {
      return;
    }

    const [mineFiles, otherFiles] = [pairOf(mine.file), pairOf(other.file)];

    for (const i of [0, 1]) {
      const one = await textAt(world, mineFiles[i]!);
      const two = await textAt(world, otherFiles[i]!);

      await writeOrDrop(world, mineFiles[i]!, two);
      await writeOrDrop(world, otherFiles[i]!, one);
    }

    await world.edit((all) =>
      all.map((entry) => {
        if (entry.id === SCHEMA_X.id) {
          return { ...entry, file: other.file };
        }

        if (entry.id === SCHEMA_Z.id) {
          return { ...entry, file: mine.file };
        }

        return entry;
      }),
    );
  },
  'drops the entry of X': (world) =>
    world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id)),
  'drops the entry and the files of X': async (world) => {
    const mine = await mineIn(world);

    if (mine === undefined) {
      return;
    }

    for (const file of pairOf(mine.file)) {
      await drop(world, file);
    }

    await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
  },
  'drops the entry of X, a file of another without an entry is there': async (world) => {
    const mine = await mineIn(world);

    if (mine === undefined) {
      return;
    }

    await world.put(mine.file, toJsonText(schemaOf('sch_third', 'third')));
    await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
  },
  'corrects the path of X, a file of another without an entry is there': async (world, index) => {
    await world.put(
      `schemas/alien${index}.json`,
      toJsonText(schemaOf(`sch_alien${index}`, 'alien')),
    );
    await world.put(
      `schemas/alien${index}.contracts.json`,
      toJsonText(contractsOf(`sch_alien${index}`)),
    );
    await point(world, SCHEMA_X.id, `schemas/alien${index}.json`);
  },
  'corrects the path of X, X of a newer format is there': async (world, index) => {
    await world.put(
      `schemas/next${index}.json`,
      toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 2 }),
    );
    await point(world, SCHEMA_X.id, `schemas/next${index}.json`);
  },
  'swaps the entries of X and Z, the files stay': async (world) => {
    const mine = await mineIn(world);
    const other = (await world.entries()).find((entry) => entry.id === SCHEMA_Z.id)!;

    if (mine === undefined) {
      return;
    }

    await world.edit((all) =>
      all.map((entry) => {
        if (entry.id === SCHEMA_X.id) {
          return { ...entry, file: other.file };
        }

        if (entry.id === SCHEMA_Z.id) {
          return { ...entry, file: mine.file };
        }

        return entry;
      }),
    );
  },
  'returns the entry of X with its first file': async (world) => {
    const entries = await world.entries();

    if (entries.some((entry) => entry.id !== SCHEMA_X.id && entry.file === SCHEMA_X.file)) {
      return;
    }

    const content = await textAt(world, SCHEMA_X.file);

    if (keysIn(content ?? '').id !== SCHEMA_X.id) {
      await world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_X.id, 'x')));
      await world.put(contractsFileOf(SCHEMA_X.file), toJsonText(contractsOf(SCHEMA_X.id)));
    }

    await world.edit((all) => [
      { id: SCHEMA_X.id, file: SCHEMA_X.file, name: 'x' },
      ...all.filter((entry) => entry.id !== SCHEMA_X.id),
    ]);
  },
};

type When = 'before the write' | 'after the write';
const WHEN: When[] = ['before the write', 'after the write'];

interface Step {
  when: When;
  act: string;
}

interface Trial {
  op: OpName;
  /** X is deleted and another program has its file: a save goes to x-2.json. */
  isGone: boolean;
  steps: readonly Step[];
}

interface Program {
  world: World;
  one: Window;
  /** The disk after each change of the other program. */
  seen: Snap[];
  /** Files the operation was about to write when the program came in: between the two nothing can be checked. */
  racing: Set<string>;
}

async function takeX(world: World): Promise<void> {
  await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
  await world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_third', 'third')));
  await world.remove(contractsFileOf(SCHEMA_X.file));
}

function armStep({ world, one, seen, racing }: Program, { when, act }: Step, i: number): void {
  const go = async () => {
    if (when === 'before the write') {
      const last = one.storage.log[one.storage.log.length - 1]!.path;

      // the write of project.json itself: nothing is read after it, that window is not closed (architecture.md)
      if (last.endsWith('project.json')) {
        return;
      }

      racing.add(last.slice(world.dir.length + 1));
    }

    await ACTS[act]!(world, i + 1);
    seen.push(await world.snap());
  };

  if (when === 'before the write') {
    one.storage.before({ op: 'writeText', ends: '', nth: i + 1 }, go);
  } else {
    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 * (i + 1) }, go);
  }
}

interface Answer {
  ok: boolean;
  error?: { code: string; path: string };
  isWritten?: boolean;
  isLost?: boolean;
}

interface Call {
  op: string;
  path: string;
}

/** A finished operation and what its files are judged by. */
interface Ended extends Program {
  op: OpName;
  result: Answer;
  log: Call[];
  after: Snap;
  reads: number;
  /** The disk after the last change of the other program. */
  then: Snap | undefined;
  mine: RawEntry | undefined;
  /** Only the contracts were written, beside a schema file that is gone. */
  isBeside: boolean;
  /** The program came in between the last look and the write: nothing is read after it, the answer cannot know. */
  isUnseen: boolean;
}

async function endOf(program: Program, { op, steps }: Trial): Promise<Ended> {
  const { world, one, seen, racing } = program;
  const result = (await run(one, op)) as Answer;
  const log = one.storage.log.map((call) => ({
    op: call.op,
    path: call.path.slice(world.dir.length + 1),
  }));
  const after = await world.snap();
  const reads = log.filter((call) => call.op === 'readText' && call.path === 'project.json').length;
  const mine = entriesIn(after).find((entry) => entry.id === SCHEMA_X.id);
  const isBeside = op === 'contracts' && result.ok && result.isLost === true;
  const isUnseen =
    racing.has(contractsFileOf(SCHEMA_X.file)) &&
    steps[seen.length - 1]?.when === 'before the write';
  const then = seen[seen.length - 1];

  return { ...program, op, result, log, after, reads, then, mine, isBeside, isUnseen };
}

function isFileOfX(snap: Snap, file: string): boolean {
  const { id, schemaId } = keysIn(snap[file]);

  return (id ?? schemaId) === SCHEMA_X.id;
}

/** A file of a live schema other than X that the operation had no right to change and did. */
function isOverwritten({ then, after, racing }: Ended, file: string): boolean {
  // a file of X under the entry of another stays that of X, so its rollback is no loss of the other
  if (racing.has(file) || isFileOfX(then!, file)) {
    return false;
  }

  return then![file] !== undefined && after[file] !== then![file];
}

// the live schemas other than X: entries and files as the other program left them
function wrongOthers(ended: Ended): string[] {
  const { then, after } = ended;

  if (then === undefined) {
    return [];
  }

  const wrong: string[] = [];
  const theirs = entriesIn(then).filter((entry) => entry.id !== SCHEMA_X.id);
  const now = entriesIn(after).filter((entry) => entry.id !== SCHEMA_X.id);

  if (JSON.stringify(now) !== JSON.stringify(theirs)) {
    wrong.push('the entry of another changed');
  }

  const files = theirs.flatMap((entry) => pairOf(entry.file).map((file) => ({ entry, file })));

  for (const { entry, file } of files) {
    if (isOverwritten(ended, file)) {
      const state = after[file] === undefined ? 'gone' : 'overwritten';

      wrong.push(`${file} of ${entry.id} is ${state}`);
    }
  }

  return wrong;
}

// whatever the entries say, a schema file that names another owner, or a newer format, is not touched
function wrongForeignSchemas({ then, after, racing }: Ended): string[] {
  const wrong: string[] = [];

  for (const [key, content] of Object.entries(then ?? {})) {
    if (key === 'project.json' || key.includes('.contracts.') || racing.has(key)) {
      continue;
    }

    const inside = keysIn(content) as { id?: string; formatVersion?: number };

    if (inside.id === undefined || (inside.id === SCHEMA_X.id && inside.formatVersion === 1)) {
      continue;
    }

    if (after[key] !== content) {
      wrong.push(`${key} with ${inside.id} inside is not whole`);
    }
  }

  return wrong;
}

function wrongEntries({ after, isBeside, isUnseen, mine }: Ended): string[] {
  const wrong: string[] = [];
  const files = entriesIn(after).map((entry) => entry.file);

  if (new Set(files).size !== files.length) {
    wrong.push('two entries of one file');
  }

  if (isBeside && !isUnseen && mine !== undefined) {
    wrong.push('lost, but the entry is there');
  }

  return wrong;
}

// only the contracts, only with `isLost`, and only while x.json is not there
function wrongBeside({ after, then, isUnseen }: Ended): string[] {
  const wrong: string[] = [];

  if (!isUnseen && after[SCHEMA_X.file] !== undefined) {
    wrong.push('lost, but the schema file is there');
  }

  if (!(after[contractsFileOf(SCHEMA_X.file)] ?? '').includes('/edit')) {
    wrong.push('lost, and the contracts are not there');
  }

  if (then !== undefined && after['project.json'] !== then['project.json']) {
    wrong.push('lost, but project.json changed');
  }

  return wrong;
}

function hasTwoNames(schema: string | undefined, mine: RawEntry): boolean {
  return keysIn(schema).name !== 'New' || mine.name !== 'New';
}

function hasEdit(schema: string | undefined): boolean {
  return schema !== undefined && markOf(JSON.parse(schema)) === 'edit';
}

/** What the accepted operation should have left under the entry of X. */
function wrongResult(op: OpName, after: Snap, mine: RawEntry): string | null {
  const schema = after[mine.file];
  const doc = after[contractsFileOf(mine.file)] ?? '';

  if (op === 'save') {
    return hasEdit(schema) ? null : 'ok, but the edit is not under the entry';
  }

  if (op === 'rename') {
    return hasTwoNames(schema, mine) ? 'ok, but two names' : null;
  }

  return wrongDoc(op, doc);
}

function wrongDoc(op: OpName, doc: string): string | null {
  if (op === 'contracts') {
    return doc.includes('/edit') ? null : 'ok, but no contracts there';
  }

  const isEmpty = JSON.stringify(JSON.parse(doc || '{}').edges) === '{}';

  return isEmpty ? null : 'ok, but the contracts are not empty';
}

function wrongAccepted(ended: Ended): string[] {
  const { op, after, one, mine, isBeside } = ended;

  if (isBeside) {
    return wrongBeside(ended);
  }

  if (mine === undefined) {
    return ['ok, but no entry'];
  }

  const result = wrongResult(op, after, mine);
  const wrong = result === null ? [] : [result];

  if (one.fileOf(SCHEMA_X.id) !== mine.file) {
    wrong.push('the window has another path');
  }

  return wrong;
}

function wrongRefusal({ world, result, then, after }: Ended): string[] {
  const wrong: string[] = [];
  const { path } = result.error!;

  if (!path.startsWith(world.dir)) {
    wrong.push(`the refusal names ${path}`);
  }

  if (then !== undefined && after['project.json'] !== then['project.json']) {
    wrong.push('refused, but project.json changed');
  }

  return wrong;
}

/** The files this operation wrote, but for project.json and the copies. */
function writtenFiles({ log }: Ended): Set<string> {
  const isOwnFile = (path: string) => path !== 'project.json' && !path.includes('.bak.');
  const isOwnWrite = (call: Call) => /^write/.test(call.op) && isOwnFile(call.path);

  return new Set(log.filter(isOwnWrite).map((call) => call.path));
}

function isOfX(content: string | undefined): boolean {
  return content !== undefined && (keysIn(content).id ?? keysIn(content).schemaId) === SCHEMA_X.id;
}

// a file this operation wrote and left behind
function wrongLeftBehind(ended: Ended): string[] {
  const { after, mine, isBeside } = ended;
  const own = pairOf(mine?.file ?? (isBeside ? SCHEMA_X.file : ''));
  const left = [...writtenFiles(ended)].filter((file) => isOfX(after[file]) && !own.includes(file));

  return left.map((file) => `${file} is left behind`);
}

// a refusal keeps every file of X, but for the one at a path that is another's now
function wrongKept({ then, after }: Ended): string[] {
  const others = entriesIn(after).filter((entry) => entry.id !== SCHEMA_X.id);
  const isHeldByOther = (file: string) => others.some((entry) => pairOf(entry.file).includes(file));
  const wrong: string[] = [];

  for (const [key, content] of Object.entries(then ?? {})) {
    const isDropped = isOfX(content) && !isOfX(after[key]);

    if (key !== 'project.json' && isDropped && !isHeldByOther(key)) {
      wrong.push(`refused, but ${key} of X is ${after[key] === undefined ? 'gone' : 'another'}`);
    }
  }

  return wrong;
}

// after a repeat the contracts file project.json names for X now (without an entry, the one written last) has the text
function wrongSaidAfterRepeat(ended: Ended): string[] {
  const { op, after, mine, log, result } = ended;
  const lastContractsPath = log.findLast(
    (call) => call.op === 'writeText' && call.path.endsWith('.contracts.json'),
  )?.path;
  const name = mine?.file ?? lastContractsPath?.replace('.contracts.json', '.json') ?? '';
  const isThere = name.startsWith('schemas/') && after[contractsFileOf(name)] === SENT[op];

  return result.isWritten === isThere
    ? []
    : [`written ${result.isWritten} after a repeat, the text is there: ${isThere}`];
}

function wrongSaidWritten(ended: Ended): string[] {
  const { result, reads, after } = ended;

  if (result.isWritten === undefined) {
    return [];
  }

  if (reads > 2) {
    return wrongSaidAfterRepeat(ended);
  }

  const isThere = [...writtenFiles(ended)].some((file) => isOfX(after[file]));

  return result.isWritten === isThere
    ? []
    : [`written ${result.isWritten}, but the file is there: ${isThere}`];
}

function wrongAnswer(ended: Ended): string[] {
  if (ended.result.ok) {
    return [...wrongAccepted(ended), ...wrongLeftBehind(ended)];
  }

  return [...wrongRefusal(ended), ...wrongKept(ended), ...wrongSaidWritten(ended)];
}

/** One run; what is wrong, and what came out. */
async function trial(task: Trial) {
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
  const one = await world.open();

  if (task.isGone) {
    await takeX(world);
  }

  const program: Program = { world, one, seen: [], racing: new Set() };

  for (const [i, step] of task.steps.entries()) {
    armStep(program, step, i);
  }

  const ended = await endOf(program, task);
  const { result, reads, seen } = ended;
  const wrong = reads > 4 ? [`project.json read ${reads} times`] : [];

  wrong.push(
    ...wrongOthers(ended),
    ...wrongForeignSchemas(ended),
    ...wrongEntries(ended),
    ...wrongAnswer(ended),
  );

  return {
    wrong,
    seen: seen.length,
    ok: result.ok,
    reads,
    written: result.ok ? undefined : result.isWritten,
  };
}

const STEPS: Step[] = WHEN.flatMap((when) => Object.keys(ACTS).map((act) => ({ when, act })));

const PAIRS: Step[][] = STEPS.flatMap((first) =>
  [undefined, ...STEPS].map((second) => (second === undefined ? [first] : [first, second])),
);

interface Totals {
  bad: string[];
  tally: { runs: number; ok: number; refused: number; repeated: number; both: number };
  answers: { written: number; 'not written': number };
}

function count(
  { bad, tally, answers }: Totals,
  steps: readonly Step[],
  outcome: Awaited<ReturnType<typeof trial>>,
): void {
  tally.runs += 1;
  tally[outcome.ok ? 'ok' : 'refused'] += 1;

  if (outcome.reads > 2) {
    tally.repeated += 1;
  }

  if (outcome.seen === 2) {
    tally.both += 1;
  }

  if (outcome.reads > 2 && outcome.written !== undefined) {
    answers[outcome.written ? 'written' : 'not written'] += 1;
  }

  for (const why of outcome.wrong) {
    bad.push(`${steps.map((step) => `${step.when}: ${step.act}`).join(' | ')} => ${why}`);
  }
}

async function tryEveryPair(op: OpName, isGone: boolean): Promise<Totals> {
  const totals: Totals = {
    bad: [],
    tally: { runs: 0, ok: 0, refused: 0, repeated: 0, both: 0 },
    answers: { written: 0, 'not written': 0 },
  };

  for (const steps of PAIRS) {
    count(totals, steps, await trial({ op, isGone, steps }));
  }

  return totals;
}

describe('one change in the middle of an operation, then a second one in the middle of its repeat', () => {
  it.each<[OpName, boolean]>([
    ['save', false],
    ['save', true],
    ['rename', false],
    ['contracts', false],
    ['start over', false],
  ])('%s, X was deleted before it: %s', async (op, isGone) => {
    const { bad, tally, answers } = await tryEveryPair(op, isGone);

    expect(bad).toEqual([]);

    // the runs did get to what they are for
    for (const [what, total] of Object.entries(tally)) {
      expect(total, what).toBeGreaterThanOrEqual(15);
    }

    if (op === 'contracts' || op === 'start over') {
      for (const [what, total] of Object.entries(answers)) {
        expect(total, what).toBeGreaterThanOrEqual(10);
      }
    }
  });
});

it('control: a run without a change is one write, and the checks see what is wrong', async () => {
  for (const op of OPS) {
    expect(await trial({ op, isGone: false, steps: [] })).toEqual({
      wrong: [],
      seen: 0,
      ok: true,
      reads: 2,
      written: undefined,
    });
  }
});
