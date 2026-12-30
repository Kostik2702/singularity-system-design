// @vitest-environment node
// SSD-798, stage A (tester): random runs through the session. The person edits the contracts or the sheet of X, saves,
// renames Z; after a write of the contracts another program drops the entry of X and erases or replaces that file, once
// or in the repeat too, or a write fails. After a refusal it may also act between two saves. A foreign file is never lost
// and the file of the live Z never changes; "saved" means that the disk has what the screen shows.
import { expect, it } from 'vitest';
import { SCHEMA_X, SCHEMA_Z, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import { XC, edited } from './stage';
import type { Stage } from './stage';

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const EDITS = ['contracts', 'contracts', 'sheet', 'both', 'nothing', 'rename Z'] as const;
const THERE = ['nothing', 'nothing', 'Z', 'gone', 'junk', 'newer'] as const;
const FAILS = [XC, 'project.json', SCHEMA_X.file] as const;

interface Step {
  edit: (typeof EDITS)[number];
  /** What lies at the path after the writes of the contracts number 1 and 2. */
  after: ((typeof THERE)[number] | null)[];
  /** The write that fails from the first interference on. */
  fails: (typeof FAILS)[number] | null;
  /** Only when the last save was refused in doubt: put there between the saves. */
  between: (typeof THERE)[number] | null;
}

function draw(rand: () => number): Step {
  const pick = <Item>(all: readonly Item[]): Item => all[Math.floor(rand() * all.length)]!;

  return {
    edit: pick(EDITS),
    after: [rand() < 0.6 ? pick(THERE) : null, rand() < 0.4 ? pick(THERE) : null],
    fails: rand() < 0.2 ? pick(FAILS) : null,
    between: rand() < 0.3 ? pick(THERE) : null,
  };
}

async function run(steps: readonly Step[], counts: Record<string, number>): Promise<string | null> {
  const note = (key: string) => {
    counts[key] = (counts[key] ?? 0) + 1;

    return counts[key];
  };

  const stage: Stage = await edited();
  let count = 0;
  const foreign: string[] = [];
  const texts = {
    Z: () => {
      count += 1;

      return toJsonText(contractsOf(SCHEMA_Z.id, `/z${count}`));
    },
    gone: () => {
      count += 1;

      return toJsonText(contractsOf('sch_gone', `/gone${count}`));
    },
    junk: () => {
      count += 1;

      return `<<<<<<< HEAD ${count}`;
    },
    newer: () => {
      count += 1;

      return toJsonText({ ...contractsOf('sch_gone', `/newer${count}`), formatVersion: 99 });
    },
  };
  /** The other program takes away its own file with its own hand: that one is not looked for any more. */
  const put = async (what: (typeof THERE)[number]) => {
    const was = (await stage.w.has(XC)) ? await stage.w.get(XC) : null;

    if (was !== null && foreign.includes(was)) {
      foreign.splice(foreign.indexOf(was), 1);
    }

    if (what === 'nothing') {
      if (was !== null) {
        await stage.w.remove(XC);
      }

      return;
    }

    const content = texts[what]();

    foreign.push(content);
    await stage.w.put(XC, content);
  };

  const kept = async (): Promise<string | null> => {
    const files = await stage.w.snap();
    const bytes = (text: string) => Buffer.from(text).toString('latin1');

    for (const text of foreign) {
      const places = Object.keys(files).filter((name) => files[name] === bytes(text));
      const live = text.includes('"sch_z"') || text.includes('"formatVersion": 99');

      if (places.length === 0) {
        return `lost: ${text}`;
      }

      if (live && !places.includes(XC)) {
        return `moved away: ${text}`;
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

    step.after.forEach((what, index) => {
      if (what === null || (index === 1 && step.after[0] === null)) {
        return;
      }

      stage.st.before('writeText', XC, index + 1, () => {
        stage.st.before('readText', 'project.json', 1, async () => {
          hit = true;
          await stage.dropEntry();
          await put(what);

          if (step.fails !== null) {
            stage.st.break('writeText', step.fails);
          }
        });
      });
    });

    if (step.edit === 'contracts' || step.edit === 'both') {
      stage.retitle((title = `t${i}`));
    }

    if (step.edit === 'sheet' || step.edit === 'both') {
      stage.move((x = i + 10));
    }

    if (step.edit === 'rename Z') {
      // the entry of X may come back with it, and nothing else of X is touched
      const before = (await stage.w.has(XC)) ? await stage.w.get(XC) : null;

      await stage.session.rename(SCHEMA_Z.id, `z${i}`);

      if (((await stage.w.has(XC)) ? await stage.w.get(XC) : null) !== before) {
        return `step ${i}: rename`;
      }
    }

    const from = stage.st.log.length;

    await stage.save();
    stage.st.forget();
    stage.st.mend();

    if (stage.calls(from).filter((call) => call === `writeText ${XC}`).length > 2) {
      return `step ${i}: writes`;
    }

    const lost = await kept();

    if (lost !== null) {
      return `step ${i} (${stage.status()}): ${lost}`;
    }

    if (stage.status() === 'saved') {
      doubted = false;

      if (!hit) {
        continue;
      }

      note('saved after the interference');

      if ((await stage.w.fileOf(SCHEMA_X.id)) !== SCHEMA_X.file) {
        return `step ${i}: saved, no entry`;
      }

      if ((await stage.titleOnDisk()) !== title) {
        return `step ${i}: saved, the contracts are not there`;
      }

      if (x !== 0 && (await stage.nodeOnDisk()).x !== x) {
        return `step ${i}: saved, the sheet is not there`;
      }
    } else {
      note(`refused: ${stage.error()?.code}`);
      const { lastError } = stage.open().persistence;

      // the contracts landed and project.json did not: the file is its own again
      if ((lastError as { hasWrittenContracts?: boolean }).hasWrittenContracts) {
        doubted = false;
      } else if (hit) {
        doubted = true;
      }
    }
  }

  // nobody is in the way any more: one save, and everything is there
  if ((await stage.w.has(XC)) && foreign.includes(await stage.w.get(XC))) {
    await put('nothing');
  }

  stage.retitle('last');
  await stage.save();

  if (stage.status() !== 'saved') {
    return `the end: ${stage.error()?.code}`;
  }

  if (
    (await stage.titleOnDisk()) !== 'last' ||
    (await stage.w.fileOf(SCHEMA_X.id)) !== SCHEMA_X.file
  ) {
    return 'the end';
  }

  return kept();
}

const RUNS = Number(process.env.ACC_RUNS ?? 150);

it(`${RUNS} random runs of the session keep every rule`, async () => {
  const rand = mulberry32(Number(process.env.ACC_SEED ?? 798));
  const counts: Record<string, number> = {};

  for (let index = 0; index < RUNS; index += 1) {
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

    expect.fail(`run ${index}: ${why}\n${JSON.stringify(steps, null, 1)}`);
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
