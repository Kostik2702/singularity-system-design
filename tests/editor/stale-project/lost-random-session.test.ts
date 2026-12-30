// @vitest-environment node
// Random runs through the session while another program drops the entry of X and erases or replaces its contracts.
// A foreign file is never lost, the file of Z never changes, and "saved" means the disk has what is on screen.
import { expect, it } from 'vitest';
import { SCHEMA_X, SCHEMA_Z, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, edited } from './stage';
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
const FAILS = [CONTRACTS_PATH_X, 'project.json', SCHEMA_X.file] as const;

interface Step {
  edit: (typeof EDITS)[number];
  /** What lies at the path after the writes of the contracts number 1 and 2. */
  after: ((typeof THERE)[number] | null)[];
  /** The write that fails from the first interference on. */
  fails: (typeof FAILS)[number] | null;
  /** Only when the last save was refused in doubt: put there between the saves. */
  between: (typeof THERE)[number] | null;
}

function draw(random: () => number): Step {
  const pick = <Item>(all: readonly Item[]): Item => all[Math.floor(random() * all.length)]!;

  return {
    edit: pick(EDITS),
    after: [random() < 0.6 ? pick(THERE) : null, random() < 0.4 ? pick(THERE) : null],
    fails: random() < 0.2 ? pick(FAILS) : null,
    between: random() < 0.3 ? pick(THERE) : null,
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
  const contractsNow = async () => {
    const isThere = await stage.world.has(CONTRACTS_PATH_X);

    return isThere ? stage.world.get(CONTRACTS_PATH_X) : null;
  };

  /** The other program takes away its own file with its own hand: that one is not looked for any more. */
  const put = async (what: (typeof THERE)[number]) => {
    const was = await contractsNow();

    if (was !== null && foreign.includes(was)) {
      foreign.splice(foreign.indexOf(was), 1);
    }

    if (what === 'nothing') {
      if (was !== null) {
        await stage.world.remove(CONTRACTS_PATH_X);
      }

      return;
    }

    const content = texts[what]();

    foreign.push(content);
    await stage.world.put(CONTRACTS_PATH_X, content);
  };

  const kept = async (): Promise<string | null> => {
    const files = await stage.world.snap();
    const bytes = (text: string) => Buffer.from(text).toString('latin1');

    for (const text of foreign) {
      const places = Object.keys(files).filter((name) => files[name] === bytes(text));
      const isLive = text.includes('"sch_z"') || text.includes('"formatVersion": 99');

      if (places.length === 0) {
        return `lost: ${text}`;
      }

      if (isLive && !places.includes(CONTRACTS_PATH_X)) {
        return `moved away: ${text}`;
      }
    }

    return null;
  };

  let title = 'loaded';
  let x = 0;
  let isDoubted = false;
  let isHit = false;

  const interfere = async (what: (typeof THERE)[number], fails: Step['fails']) => {
    isHit = true;
    await stage.dropEntry();
    await put(what);

    if (fails !== null) {
      stage.storage.break('writeText', fails);
    }
  };

  /** The other program acts after the writes of the contracts that the step names. */
  const arm = ({ after, fails }: Step) => {
    after.forEach((what, index) => {
      if (what === null || (index === 1 && after[0] === null)) {
        return;
      }

      stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: index + 1 }, () => {
        stage.storage.before({ op: 'readText', ends: 'project.json', nth: 1 }, () =>
          interfere(what, fails),
        );
      });
    });
  };

  const edit = async ({ edit: kind }: Step, i: number): Promise<string | null> => {
    if (kind === 'contracts' || kind === 'both') {
      title = `t${i}`;
      stage.retitle(title);
    }

    if (kind === 'sheet' || kind === 'both') {
      x = i + 10;
      stage.move(x);
    }

    if (kind !== 'rename Z') {
      return null;
    }

    // the entry of X may come back with it, and nothing else of X is touched
    const before = await contractsNow();

    await stage.session.rename(SCHEMA_Z.id, `z${i}`);
    const now = await contractsNow();

    return now === before ? null : `step ${i}: rename`;
  };

  const wrongSaved = async (i: number): Promise<string | null> => {
    const fileOfX = await stage.world.fileOf(SCHEMA_X.id);

    if (fileOfX !== SCHEMA_X.file) {
      return `step ${i}: saved, no entry`;
    }

    const titled = await stage.titleOnDisk();

    if (titled !== title) {
      return `step ${i}: saved, the contracts are not there`;
    }

    if (x === 0) {
      return null;
    }

    const node = await stage.nodeOnDisk();

    return node.x === x ? null : `step ${i}: saved, the sheet is not there`;
  };

  const afterRefusal = () => {
    note(`refused: ${stage.error()?.code}`);
    const { lastError } = stage.open().persistence;

    // the contracts landed and project.json did not: the file is its own again
    if ((lastError as { hasWrittenContracts?: boolean }).hasWrittenContracts) {
      isDoubted = false;
    } else if (isHit) {
      isDoubted = true;
    }
  };

  const judge = async (i: number): Promise<string | null> => {
    if (stage.status() !== 'saved') {
      afterRefusal();

      return null;
    }

    isDoubted = false;

    if (!isHit) {
      return null;
    }

    note('saved after the interference');

    return wrongSaved(i);
  };

  const play = async (step: Step, i: number): Promise<string | null> => {
    if (isDoubted && step.between !== null) {
      await put(step.between);
      note('between');
    }

    isHit = false;
    arm(step);
    const renamed = await edit(step, i);

    if (renamed !== null) {
      return renamed;
    }

    const from = stage.storage.log.length;

    await stage.save();
    stage.storage.forget();
    stage.storage.mend();

    if (stage.calls(from).filter((call) => call === `writeText ${CONTRACTS_PATH_X}`).length > 2) {
      return `step ${i}: writes`;
    }

    const lost = await kept();

    if (lost !== null) {
      return `step ${i} (${stage.status()}): ${lost}`;
    }

    return judge(i);
  };

  const isForeignThere = async () => {
    const now = await contractsNow();

    return now !== null && foreign.includes(now);
  };

  // nobody is in the way any more: one save, and everything is there
  const finish = async (): Promise<string | null> => {
    const isForeign = await isForeignThere();

    if (isForeign) {
      await put('nothing');
    }

    stage.retitle('last');
    await stage.save();

    if (stage.status() !== 'saved') {
      return `the end: ${stage.error()?.code}`;
    }

    const isTitled = (await stage.titleOnDisk()) === 'last';

    if (!isTitled) {
      return 'the end';
    }

    const fileOfX = await stage.world.fileOf(SCHEMA_X.id);

    if (fileOfX !== SCHEMA_X.file) {
      return 'the end';
    }

    return kept();
  };

  for (const [i, step] of steps.entries()) {
    const why = await play(step, i);

    if (why !== null) {
      return why;
    }
  }

  return finish();
}

const RUNS = Number(process.env.ACC_RUNS ?? 150);

it(`${RUNS} random runs of the session keep every rule`, async () => {
  const random = mulberry32(Number(process.env.ACC_SEED ?? 798));
  const counts: Record<string, number> = {};

  for (let index = 0; index < RUNS; index += 1) {
    let steps = Array.from({ length: 6 }, () => draw(random));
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
