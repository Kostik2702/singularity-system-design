// @vitest-environment node
// SSD-798, stage A (tester): random runs through the session. The person edits the contracts or the sheet of X, saves,
// renames Z; after a write of the contracts another program drops the entry of X and erases or replaces that file, once
// or in the repeat too, or a write fails. After a refusal it may also act between two saves. A foreign file is never lost
// and the file of the live Z never changes; "saved" means that the disk has what the screen shows.
import { expect, it } from 'vitest';
import { X, Z, contractsOf, text } from '@tests/storage/stale-project/support';
import { XC, edited } from './stage';
import type { Stage } from './stage';

function mulberry32(seed: number): () => number {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EDITS = ['contracts', 'contracts', 'sheet', 'both', 'nothing', 'rename Z'] as const;
const THERE = ['nothing', 'nothing', 'Z', 'gone', 'junk', 'newer'] as const;
const FAILS = [XC, 'project.json', X.file] as const;

interface Step {
  edit: (typeof EDITS)[number];
  /** What lies at the path after the writes of the contracts number 1 and 2. */
  after: ((typeof THERE)[number] | null)[];
  /** The write that fails from the first interference on. */
  fails: (typeof FAILS)[number] | null;
  /** Only when the last save was refused in doubt: put there between the saves. */
  between: (typeof THERE)[number] | null;
}
const draw = (rand: () => number): Step => {
  const pick = <T>(all: readonly T[]): T => all[Math.floor(rand() * all.length)]!;

  return {
    edit: pick(EDITS),
    after: [rand() < 0.6 ? pick(THERE) : null, rand() < 0.4 ? pick(THERE) : null],
    fails: rand() < 0.2 ? pick(FAILS) : null,
    between: rand() < 0.3 ? pick(THERE) : null,
  };
};

async function run(steps: readonly Step[], counts: Record<string, number>): Promise<string | null> {
  const note = (key: string) => (counts[key] = (counts[key] ?? 0) + 1);
  const s: Stage = await edited();
  let n = 0;
  const foreign: string[] = [];
  const texts = {
    Z: () => text(contractsOf(Z.id, `/z${(n += 1)}`)),
    gone: () => text(contractsOf('sch_gone', `/gone${(n += 1)}`)),
    junk: () => `<<<<<<< HEAD ${(n += 1)}`,
    newer: () => text({ ...contractsOf('sch_gone', `/newer${(n += 1)}`), formatVersion: 99 }),
  };
  /** The other program takes away its own file with its own hand: that one is not looked for any more. */
  const put = async (what: (typeof THERE)[number]) => {
    const was = (await s.w.has(XC)) ? await s.w.get(XC) : null;

    if (was !== null && foreign.includes(was)) {
      foreign.splice(foreign.indexOf(was), 1);
    }

    if (what === 'nothing') {
      if (was !== null) {
        await s.w.remove(XC);
      }

      return;
    }

    const content = texts[what]();

    foreign.push(content);
    await s.w.put(XC, content);
  };

  const kept = async (): Promise<string | null> => {
    const files = await s.w.snap();
    const bytes = (t: string) => Buffer.from(t).toString('latin1');

    for (const t of foreign) {
      const places = Object.keys(files).filter((name) => files[name] === bytes(t));
      const live = t.includes('"sch_z"') || t.includes('"formatVersion": 99');

      if (places.length === 0) {
        return `lost: ${t}`;
      }

      if (live && !places.includes(XC)) {
        return `moved away: ${t}`;
      }
    }

    return null;
  };

  let title = 'loaded';
  let x = 0;
  let doubted = false;

  for (const [i, step] of steps.entries()) {
    if (doubted && step.between !== null) {
      await put(step.between);
      note('between');
    }

    let hit = false;

    step.after.forEach((what, k) => {
      if (what === null || (k === 1 && step.after[0] === null)) {
        return;
      }

      s.st.before('writeText', XC, k + 1, () => {
        s.st.before('readText', 'project.json', 1, async () => {
          hit = true;
          await s.dropEntry();
          await put(what);

          if (step.fails !== null) {
            s.st.break('writeText', step.fails);
          }
        });
      });
    });

    if (step.edit === 'contracts' || step.edit === 'both') {
      s.retitle((title = `t${i}`));
    }

    if (step.edit === 'sheet' || step.edit === 'both') {
      s.move((x = i + 10));
    }

    if (step.edit === 'rename Z') {
      // the entry of X may come back with it, and nothing else of X is touched
      const before = (await s.w.has(XC)) ? await s.w.get(XC) : null;

      await s.session.rename(Z.id, `z${i}`);

      if (((await s.w.has(XC)) ? await s.w.get(XC) : null) !== before) {
        return `step ${i}: rename`;
      }
    }

    const from = s.st.log.length;

    await s.save();
    s.st.forget();
    s.st.mend();

    if (s.calls(from).filter((c) => c === `writeText ${XC}`).length > 2) {
      return `step ${i}: writes`;
    }

    const lost = await kept();

    if (lost !== null) {
      return `step ${i} (${s.status()}): ${lost}`;
    }

    if (s.status() === 'saved') {
      doubted = false;

      if (!hit) {
        continue;
      }

      note('saved after the interference');

      if ((await s.w.fileOf(X.id)) !== X.file) {
        return `step ${i}: saved, no entry`;
      }

      if ((await s.titleOnDisk()) !== title) {
        return `step ${i}: saved, the contracts are not there`;
      }

      if (x !== 0 && (await s.nodeOnDisk()).x !== x) {
        return `step ${i}: saved, the sheet is not there`;
      }
    } else {
      note(`refused: ${s.error()?.code}`);
      const { lastError } = s.open().persistence;

      // the contracts landed and project.json did not: the file is its own again
      if ((lastError as { hasWrittenContracts?: boolean }).hasWrittenContracts) {
        doubted = false;
      } else if (hit) {
        doubted = true;
      }
    }
  }

  // nobody is in the way any more: one save, and everything is there
  if ((await s.w.has(XC)) && foreign.includes(await s.w.get(XC))) {
    await put('nothing');
  }

  s.retitle('last');
  await s.save();

  if (s.status() !== 'saved') {
    return `the end: ${s.error()?.code}`;
  }

  if ((await s.titleOnDisk()) !== 'last' || (await s.w.fileOf(X.id)) !== X.file) {
    return 'the end';
  }

  return kept();
}

const RUNS = Number(process.env.ACC_RUNS ?? 150);

it(`${RUNS} random runs of the session keep every rule`, async () => {
  const rand = mulberry32(Number(process.env.ACC_SEED ?? 798));
  const counts: Record<string, number> = {};

  for (let n = 0; n < RUNS; n += 1) {
    let steps = Array.from({ length: 6 }, () => draw(rand));
    let why = await run(steps, counts);

    if (why === null) {
      continue;
    }

    for (let i = 0; i < steps.length;) {
      const shorter = steps.toSpliced(i, 1);
      const again = await run(shorter, {});

      if (again === null) {
        i += 1;
      } else {
        [steps, why] = [shorter, again];
      }
    }

    expect.fail(`run ${n}: ${why}\n${JSON.stringify(steps, null, 1)}`);
  }

  if (process.env.ACC_COUNTS) {
    expect.fail(JSON.stringify(counts, null, 1));
  }

  for (const [key, least] of [
    ['saved after the interference', 40],
    ['between', 20],
    ['refused: schema_mismatch', 20],
    ['refused: newer_version', 20],
    ['refused: io', 10],
  ] as const) {
    expect(counts[key] ?? 0, key).toBeGreaterThanOrEqual(least);
  }
}, 120_000);
