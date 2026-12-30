// @vitest-environment node
// SSD-789, FR-19 (tester): what another program does to the entry of X in the middle of an operation, and once more in the
// middle of its repeat. Every pair is run; what must hold is judged on the files, without the application. SSD-829: the
// file at the new path is of another schema or of a newer format.
import { describe, expect, it } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { Q, X, Z, contractsOf, markOf, memoryWorld, schemaOf, text } from './support';
import type { RawEntry, Window, World } from './support';

type Snap = Record<string, string>;
const keysIn = (content: string | undefined): { id?: string; schemaId?: string; name?: string } => {
  try {
    return JSON.parse(content ?? '') as never;
  } catch {
    return {};
  }
};

const entriesIn = (snap: Snap): RawEntry[] =>
  (JSON.parse(snap['project.json']!) as { schemas: RawEntry[] }).schemas;

const OPS = ['save', 'rename', 'contracts', 'start over'] as const;

type OpName = (typeof OPS)[number];

const run = (one: Window, op: OpName) => {
  if (op === 'save') {
    return one.save(X.id, 'edit');
  }

  if (op === 'rename') {
    return one.rename(X.id, 'New');
  }

  if (op === 'contracts') {
    return one.contracts(X.id, '/edit');
  }

  return one.startOver(X.id);
};

/** What the operation writes into the contracts file. */
const SENT: Partial<Record<OpName, string>> = {
  contracts: text(contractsOf(X.id, '/edit')),
  'start over': text({ formatVersion: 1, schemaId: X.id, edges: {} }),
};

const pairOf = (file: string) => [file, contractsFileOf(file)];
const point = (w: World, id: string, file: string) =>
  w.edit((all) => all.map((e) => (e.id === id ? { ...e, file } : e)));
const drop = async (w: World, file: string) => ((await w.has(file)) ? w.remove(file) : undefined);
const mineIn = async (w: World) => (await w.entries()).find((e) => e.id === X.id);

/** Every act leaves a project.json that is read, where no two entries share a file. `n` makes its names its own. */
const ACTS: Record<string, (w: World, n: number) => Promise<unknown>> = {
  'moves the files of X and corrects its path': async (w, n) => {
    const mine = await mineIn(w);

    if (mine === undefined) {
      return;
    }

    const to = pairOf(`schemas/moved${n}.json`);

    for (const [i, from] of pairOf(mine.file).entries()) {
      if (await w.has(from)) {
        await w.move(from, to[i]!);
      }
    }

    await point(w, X.id, to[0]!);
  },
  'corrects the path of X, no file is there': (w, n) => point(w, X.id, `schemas/none${n}.json`),
  'corrects the path of X, not JSON is there': async (w, n) => {
    for (const f of pairOf(`schemas/bad${n}.json`)) {
      await w.put(f, '{oops');
    }

    await point(w, X.id, `schemas/bad${n}.json`);
  },
  'corrects the path of X out of schemas/': (w, n) => point(w, X.id, `../out${n}.json`),
  'moves X, another schema gets its path': async (w, n) => {
    const mine = await mineIn(w);

    if (mine === undefined) {
      return;
    }

    const was = pairOf(mine.file);

    await ACTS['moves the files of X and corrects its path']!(w, n);
    await w.put(was[0]!, text(schemaOf(Q.id, 'q')));
    await w.put(was[1]!, text(contractsOf(Q.id)));
    await w.edit((all) => [
      ...all.filter((e) => e.id !== Q.id),
      { id: Q.id, file: was[0]!, name: 'q' },
    ]);
  },
  'swaps X and Z': async (w) => {
    const mine = await mineIn(w);
    const other = (await w.entries()).find((e) => e.id === Z.id)!;

    if (mine === undefined) {
      return;
    }

    const [a, b] = [pairOf(mine.file), pairOf(other.file)];

    for (const i of [0, 1]) {
      const [one, two] = [
        (await w.has(a[i]!)) ? await w.get(a[i]!) : null,
        (await w.has(b[i]!)) ? await w.get(b[i]!) : null,
      ];

      if (two === null) {
        await drop(w, a[i]!);
      } else {
        await w.put(a[i]!, two);
      }

      if (one === null) {
        await drop(w, b[i]!);
      } else {
        await w.put(b[i]!, one);
      }
    }

    await w.edit((all) =>
      all.map((e) => {
        if (e.id === X.id) {
          return { ...e, file: other.file };
        }

        if (e.id === Z.id) {
          return { ...e, file: mine.file };
        }

        return e;
      }),
    );
  },
  'drops the entry of X': (w) => w.edit((all) => all.filter((e) => e.id !== X.id)),
  'drops the entry and the files of X': async (w) => {
    const mine = await mineIn(w);

    if (mine === undefined) {
      return;
    }

    for (const f of pairOf(mine.file)) {
      await drop(w, f);
    }

    await w.edit((all) => all.filter((e) => e.id !== X.id));
  },
  'drops the entry of X, a file of another without an entry is there': async (w) => {
    const mine = await mineIn(w);

    if (mine === undefined) {
      return;
    }

    await w.put(mine.file, text(schemaOf('sch_third', 'third')));
    await w.edit((all) => all.filter((e) => e.id !== X.id));
  },
  'corrects the path of X, a file of another without an entry is there': async (w, n) => {
    await w.put(`schemas/alien${n}.json`, text(schemaOf(`sch_alien${n}`, 'alien')));
    await w.put(`schemas/alien${n}.contracts.json`, text(contractsOf(`sch_alien${n}`)));
    await point(w, X.id, `schemas/alien${n}.json`);
  },
  'corrects the path of X, X of a newer format is there': async (w, n) => {
    await w.put(`schemas/next${n}.json`, text({ ...schemaOf(X.id, 'x'), formatVersion: 2 }));
    await point(w, X.id, `schemas/next${n}.json`);
  },
  'swaps the entries of X and Z, the files stay': async (w) => {
    const mine = await mineIn(w);
    const other = (await w.entries()).find((e) => e.id === Z.id)!;

    if (mine === undefined) {
      return;
    }

    await w.edit((all) =>
      all.map((e) => {
        if (e.id === X.id) {
          return { ...e, file: other.file };
        }

        if (e.id === Z.id) {
          return { ...e, file: mine.file };
        }

        return e;
      }),
    );
  },
  'returns the entry of X with its first file': async (w) => {
    if ((await w.entries()).some((e) => e.id !== X.id && e.file === X.file)) {
      return;
    }

    if (keysIn((await w.has(X.file)) ? await w.get(X.file) : '').id !== X.id) {
      await w.put(X.file, text(schemaOf(X.id, 'x')));
      await w.put(contractsFileOf(X.file), text(contractsOf(X.id)));
    }

    await w.edit((all) => [
      { id: X.id, file: X.file, name: 'x' },
      ...all.filter((e) => e.id !== X.id),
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
  const w = await memoryWorld([X, Z]);
  const one = await w.open();

  // X is deleted and another program has its file: a save goes to x-2.json
  if (gone) {
    await w.edit((all) => all.filter((e) => e.id !== X.id));
    await w.put(X.file, text(schemaOf('sch_third', 'third')));
    await w.remove(contractsFileOf(X.file));
  }

  const seen: Snap[] = [];
  /** Files the operation was about to write when the program came in: between the two nothing can be checked. */
  const racing = new Set<string>();

  for (const [i, { when, act }] of steps.entries()) {
    const go = async () => {
      if (when === 'before the write') {
        const last = one.st.log[one.st.log.length - 1]!.path;

        // the write of project.json itself: nothing is read after it, that window is not closed (architecture.md)
        if (last.endsWith('project.json')) {
          return;
        }

        racing.add(last.slice(w.dir.length + 1));
      }

      await ACTS[act]!(w, i + 1);
      seen.push(await w.snap());
    };

    if (when === 'before the write') {
      one.st.before('writeText', '', i + 1, go);
    } else {
      one.st.before('readText', 'project.json', 2 * (i + 1), go);
    }
  }

  const r = (await run(one, op)) as {
    ok: boolean;
    error?: { code: string; path: string };
    isWritten?: boolean;
    isLost?: boolean;
  };
  const log = one.st.log.map((c) => ({ op: c.op, path: c.path.slice(w.dir.length + 1) }));
  const after = await w.snap();
  const wrong: string[] = [];
  const reads = log.filter((c) => c.op === 'readText' && c.path === 'project.json').length;

  if (reads > 4) {
    wrong.push(`project.json read ${reads} times`);
  }

  const then = seen[seen.length - 1];

  if (then !== undefined) {
    // the live schemas other than X: entries and files as the other program left them
    const theirs = entriesIn(then).filter((e) => e.id !== X.id);
    const now = entriesIn(after).filter((e) => e.id !== X.id);

    if (JSON.stringify(now) !== JSON.stringify(theirs)) {
      wrong.push('the entry of another changed');
    }

    // SSD-829: a file of X under the entry of another stays that of X, so its rollback is no loss of the other
    const ofXThen = (f: string) => {
      const { id, schemaId } = keysIn(then[f]);

      return (id ?? schemaId) === X.id;
    };

    for (const e of theirs) {
      for (const f of pairOf(e.file)) {
        if (!racing.has(f) && !ofXThen(f) && then[f] !== undefined && after[f] !== then[f]) {
          wrong.push(`${f} of ${e.id} is ${after[f] === undefined ? 'gone' : 'overwritten'}`);
        }
      }
    }
  }

  // SSD-829: whatever the entries say, a schema file that names another owner, or a newer format, is not touched
  for (const [f, content] of Object.entries(then ?? {})) {
    if (f === 'project.json' || f.includes('.contracts.') || racing.has(f)) {
      continue;
    }

    const inside = keysIn(content) as { id?: string; formatVersion?: number };

    if (inside.id === undefined || (inside.id === X.id && inside.formatVersion === 1)) {
      continue;
    }

    if (after[f] !== content) {
      wrong.push(`${f} with ${inside.id} inside is not whole`);
    }
  }

  const files = entriesIn(after).map((e) => e.file);

  if (new Set(files).size !== files.length) {
    wrong.push('two entries of one file');
  }

  const mine = entriesIn(after).find((e) => e.id === X.id);
  const beside = op === 'contracts' && r.ok && r.isLost === true;
  // the program came in between the last look and the write: nothing is read after it, the answer cannot know
  const unseen =
    racing.has(contractsFileOf(X.file)) && steps[seen.length - 1]?.when === 'before the write';

  if (beside && !unseen && mine !== undefined) {
    wrong.push('lost, but the entry is there');
  }

  if (r.ok) {
    // SSD-798, G-26: only the contracts, only with `isLost`, and only while x.json is not there
    if (beside) {
      if (!unseen && after[X.file] !== undefined) {
        wrong.push('lost, but the schema file is there');
      }

      if (!(after[contractsFileOf(X.file)] ?? '').includes('/edit')) {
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

      if (one.fileOf(X.id) !== mine.file) {
        wrong.push('the window has another path');
      }
    }
  } else {
    const path = r.error!.path;

    if (!path.startsWith(w.dir)) {
      wrong.push(`the refusal names ${path}`);
    }

    if (then !== undefined && after['project.json'] !== then['project.json']) {
      wrong.push('refused, but project.json changed');
    }
  }

  const schemasNow = entriesIn(after).filter((e) => e.id !== X.id);
  const heldByOther = (f: string) => schemasNow.some((e) => pairOf(e.file).includes(f));
  const ofX = (content: string | undefined) =>
    content !== undefined && (keysIn(content).id ?? keysIn(content).schemaId) === X.id;
  const wrote = new Set(
    log
      .filter((c) => /^write/.test(c.op) && c.path !== 'project.json' && !c.path.includes('.bak.'))
      .map((c) => c.path),
  );
  const lastC = log.findLast(
    (c) => c.op === 'writeText' && c.path.endsWith('.contracts.json'),
  )?.path;

  if (r.ok) {
    // a file this operation wrote and left behind
    for (const f of wrote) {
      if (ofX(after[f]) && !pairOf(mine?.file ?? (beside ? X.file : '')).includes(f)) {
        wrong.push(`${f} is left behind`);
      }
    }
  } else {
    // a refusal keeps every file of X, but for the one at a path that is another's now
    for (const [f, content] of Object.entries(then ?? {})) {
      if (f !== 'project.json' && ofX(content) && !ofX(after[f]) && !heldByOther(f)) {
        wrong.push(`refused, but ${f} of X is ${after[f] === undefined ? 'gone' : 'another'}`);
      }
    }

    if (r.isWritten !== undefined && reads > 2) {
      // SSD-864: the contracts file project.json names for X now (without an entry, the one written last) has the text
      const name = mine?.file ?? lastC?.replace('.contracts.json', '.json') ?? '';
      const there = name.startsWith('schemas/') && after[contractsFileOf(name)] === SENT[op];

      if (r.isWritten !== there) {
        wrong.push(`written ${r.isWritten} after a repeat, the text is there: ${there}`);
      }
    }

    if (r.isWritten !== undefined && reads <= 2) {
      const there = [...wrote].some((f) => ofX(after[f]));

      if (r.isWritten !== there) {
        wrong.push(`written ${r.isWritten}, but the file is there: ${there}`);
      }
    }
  }

  return { wrong, seen: seen.length, ok: r.ok, reads, written: r.ok ? undefined : r.isWritten };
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
        const t = await trial(op, gone, steps);

        tally.runs += 1;
        tally[t.ok ? 'ok' : 'refused'] += 1;

        if (t.reads > 2) {
          tally.repeated += 1;
        }

        if (t.seen === 2) {
          tally.both += 1;
        }

        if (t.reads > 2 && t.written !== undefined) {
          answers[t.written ? 'written' : 'not written'] += 1;
        }

        for (const why of t.wrong) {
          bad.push(`${steps.map((s) => `${s.when}: ${s.act}`).join(' | ')} => ${why}`);
        }
      }
    }

    expect(bad).toEqual([]);

    // the runs did get to what they are for
    for (const [what, n] of Object.entries(tally)) {
      expect(n, what).toBeGreaterThanOrEqual(15);
    }

    if (op === 'contracts' || op === 'start over') {
      for (const [what, n] of Object.entries(answers)) {
        expect(n, what).toBeGreaterThanOrEqual(10);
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
