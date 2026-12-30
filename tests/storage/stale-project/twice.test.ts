// @vitest-environment node
// SSD-789, FR-19 (tester): what another program does to the entry of X in the middle of an operation, and once more in the
// middle of its repeat. Every pair is run; what must hold is judged on the files, without the application. SSD-829: the
// file at the new path is of another schema or of a newer format.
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
  return (await world.has(file)) ? world.remove(file) : undefined;
}

async function mineIn(world: World) {
  return (await world.entries()).find((entry) => entry.id === SCHEMA_X.id);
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
      if (await world.has(from)) {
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
      const [one, two] = [
        (await world.has(mineFiles[i]!)) ? await world.get(mineFiles[i]!) : null,
        (await world.has(otherFiles[i]!)) ? await world.get(otherFiles[i]!) : null,
      ];

      if (two === null) {
        await drop(world, mineFiles[i]!);
      } else {
        await world.put(mineFiles[i]!, two);
      }

      if (one === null) {
        await drop(world, otherFiles[i]!);
      } else {
        await world.put(otherFiles[i]!, one);
      }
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
    if (
      (await world.entries()).some(
        (entry) => entry.id !== SCHEMA_X.id && entry.file === SCHEMA_X.file,
      )
    ) {
      return;
    }

    if (
      keysIn((await world.has(SCHEMA_X.file)) ? await world.get(SCHEMA_X.file) : '').id !==
      SCHEMA_X.id
    ) {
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

/** One run; what is wrong, and what came out. */
async function trial(op: OpName, gone: boolean, steps: readonly Step[]) {
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);
  const one = await world.open();

  // X is deleted and another program has its file: a save goes to x-2.json
  if (gone) {
    await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
    await world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_third', 'third')));
    await world.remove(contractsFileOf(SCHEMA_X.file));
  }

  const seen: Snap[] = [];
  /** Files the operation was about to write when the program came in: between the two nothing can be checked. */
  const racing = new Set<string>();

  for (const [i, { when, act }] of steps.entries()) {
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

  const result = (await run(one, op)) as {
    ok: boolean;
    error?: { code: string; path: string };
    isWritten?: boolean;
    isLost?: boolean;
  };
  const log = one.storage.log.map((call) => ({
    op: call.op,
    path: call.path.slice(world.dir.length + 1),
  }));
  const after = await world.snap();
  const wrong: string[] = [];
  const reads = log.filter((call) => call.op === 'readText' && call.path === 'project.json').length;

  if (reads > 4) {
    wrong.push(`project.json read ${reads} times`);
  }

  const then = seen[seen.length - 1];

  if (then !== undefined) {
    // the live schemas other than X: entries and files as the other program left them
    const theirs = entriesIn(then).filter((entry) => entry.id !== SCHEMA_X.id);
    const now = entriesIn(after).filter((entry) => entry.id !== SCHEMA_X.id);

    if (JSON.stringify(now) !== JSON.stringify(theirs)) {
      wrong.push('the entry of another changed');
    }

    // SSD-829: a file of X under the entry of another stays that of X, so its rollback is no loss of the other
    const ofXThen = (file: string) => {
      const { id, schemaId } = keysIn(then[file]);

      return (id ?? schemaId) === SCHEMA_X.id;
    };

    for (const entry of theirs) {
      for (const file of pairOf(entry.file)) {
        if (
          !racing.has(file) &&
          !ofXThen(file) &&
          then[file] !== undefined &&
          after[file] !== then[file]
        ) {
          wrong.push(
            `${file} of ${entry.id} is ${after[file] === undefined ? 'gone' : 'overwritten'}`,
          );
        }
      }
    }
  }

  // SSD-829: whatever the entries say, a schema file that names another owner, or a newer format, is not touched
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

  const files = entriesIn(after).map((entry) => entry.file);

  if (new Set(files).size !== files.length) {
    wrong.push('two entries of one file');
  }

  const mine = entriesIn(after).find((entry) => entry.id === SCHEMA_X.id);
  const beside = op === 'contracts' && result.ok && result.isLost === true;
  // the program came in between the last look and the write: nothing is read after it, the answer cannot know
  const unseen =
    racing.has(contractsFileOf(SCHEMA_X.file)) &&
    steps[seen.length - 1]?.when === 'before the write';

  if (beside && !unseen && mine !== undefined) {
    wrong.push('lost, but the entry is there');
  }

  if (result.ok) {
    // SSD-798, G-26: only the contracts, only with `isLost`, and only while x.json is not there
    if (beside) {
      if (!unseen && after[SCHEMA_X.file] !== undefined) {
        wrong.push('lost, but the schema file is there');
      }

      if (!(after[contractsFileOf(SCHEMA_X.file)] ?? '').includes('/edit')) {
        wrong.push('lost, and the contracts are not there');
      }

      if (then !== undefined && after['project.json'] !== then['project.json']) {
        wrong.push('lost, but project.json changed');
      }
    } else if (mine === undefined) {
      wrong.push('ok, but no entry');
    } else {
      const schema = after[mine.file];
      const doc = after[contractsFileOf(mine.file)] ?? '';

      if (op === 'save' && (schema === undefined || markOf(JSON.parse(schema)) !== 'edit')) {
        wrong.push('ok, but the edit is not under the entry');
      }

      if (op === 'rename' && (keysIn(schema).name !== 'New' || mine.name !== 'New')) {
        wrong.push('ok, but two names');
      }

      if (op === 'contracts' && !doc.includes('/edit')) {
        wrong.push('ok, but no contracts there');
      }

      if (op === 'start over' && JSON.stringify(JSON.parse(doc || '{}').edges) !== '{}') {
        wrong.push('ok, but the contracts are not empty');
      }

      if (one.fileOf(SCHEMA_X.id) !== mine.file) {
        wrong.push('the window has another path');
      }
    }
  } else {
    const path = result.error!.path;

    if (!path.startsWith(world.dir)) {
      wrong.push(`the refusal names ${path}`);
    }

    if (then !== undefined && after['project.json'] !== then['project.json']) {
      wrong.push('refused, but project.json changed');
    }
  }

  const schemasNow = entriesIn(after).filter((entry) => entry.id !== SCHEMA_X.id);
  const heldByOther = (file: string) =>
    schemasNow.some((entry) => pairOf(entry.file).includes(file));
  const ofX = (content: string | undefined) =>
    content !== undefined && (keysIn(content).id ?? keysIn(content).schemaId) === SCHEMA_X.id;
  const wrote = new Set(
    log
      .filter(
        (call) =>
          /^write/.test(call.op) && call.path !== 'project.json' && !call.path.includes('.bak.'),
      )
      .map((call) => call.path),
  );
  const lastContractsPath = log.findLast(
    (call) => call.op === 'writeText' && call.path.endsWith('.contracts.json'),
  )?.path;

  if (result.ok) {
    // a file this operation wrote and left behind
    for (const file of wrote) {
      if (ofX(after[file]) && !pairOf(mine?.file ?? (beside ? SCHEMA_X.file : '')).includes(file)) {
        wrong.push(`${file} is left behind`);
      }
    }
  } else {
    // a refusal keeps every file of X, but for the one at a path that is another's now
    for (const [key, content] of Object.entries(then ?? {})) {
      if (key !== 'project.json' && ofX(content) && !ofX(after[key]) && !heldByOther(key)) {
        wrong.push(`refused, but ${key} of X is ${after[key] === undefined ? 'gone' : 'another'}`);
      }
    }

    if (result.isWritten !== undefined && reads > 2) {
      // SSD-864: the contracts file project.json names for X now (without an entry, the one written last) has the text
      const name = mine?.file ?? lastContractsPath?.replace('.contracts.json', '.json') ?? '';
      const there = name.startsWith('schemas/') && after[contractsFileOf(name)] === SENT[op];

      if (result.isWritten !== there) {
        wrong.push(`written ${result.isWritten} after a repeat, the text is there: ${there}`);
      }
    }

    if (result.isWritten !== undefined && reads <= 2) {
      const there = [...wrote].some((file) => ofX(after[file]));

      if (result.isWritten !== there) {
        wrong.push(`written ${result.isWritten}, but the file is there: ${there}`);
      }
    }
  }

  return {
    wrong,
    seen: seen.length,
    ok: result.ok,
    reads,
    written: result.ok ? undefined : result.isWritten,
  };
}

const STEPS: Step[] = WHEN.flatMap((when) => Object.keys(ACTS).map((act) => ({ when, act })));

describe('one change in the middle of an operation, then a second one in the middle of its repeat', () => {
  it.each<[OpName, boolean]>([
    ['save', false],
    ['save', true],
    ['rename', false],
    ['contracts', false],
    ['start over', false],
  ])('%s, X was deleted before it: %s', async (op, gone) => {
    const bad: string[] = [];
    const tally = { runs: 0, ok: 0, refused: 0, repeated: 0, both: 0 };
    const answers = { written: 0, 'not written': 0 };

    for (const first of STEPS) {
      for (const second of [undefined, ...STEPS]) {
        const steps = second === undefined ? [first] : [first, second];
        const outcome = await trial(op, gone, steps);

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
    }

    expect(bad).toEqual([]);

    // the runs did get to what they are for
    for (const [what, count] of Object.entries(tally)) {
      expect(count, what).toBeGreaterThanOrEqual(15);
    }

    if (op === 'contracts' || op === 'start over') {
      for (const [what, count] of Object.entries(answers)) {
        expect(count, what).toBeGreaterThanOrEqual(10);
      }
    }
  });
});

it('control: a run without a change is one write, and the checks see what is wrong', async () => {
  for (const op of OPS) {
    expect(await trial(op, false, [])).toEqual({
      wrong: [],
      seen: 0,
      ok: true,
      reads: 2,
      written: undefined,
    });
  }
});
