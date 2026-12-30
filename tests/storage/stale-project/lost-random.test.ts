// @vitest-environment node
// SSD-798, stage A (tester): random runs. One window saves the schema X, writes its contracts, starts them over, creates,
// renames and deletes other schemas; before any call of an operation another program drops or returns the entry of X and
// erases, replaces or returns its two files, and any call may fail. The rules are those of the ticket (FR-1, FR-21 to
// FR-24, K-3, K-4; stage B: G-26, G-29, K-11 to K-13), judged by the events alone (`Meddler`). A failure is cut down to the shortest run.
import { expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/contracts';
import { contractsFileOf } from '@/storage/projects';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { Meddler, writtenBy } from './meddler';
import type { Event } from './meddler';
import { D, Tap, Window, X, Z, contractsOf, makeWorld, schemaOf, text } from './support';
import type { RawEntry, World } from './support';

function mulberry32(seed: number): () => number {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KINDS = [
  'contracts',
  'contracts',
  'contracts',
  'start over',
  'save',
  'save Z',
  'rename Z',
  'create',
  'delete D',
] as const;

type Kind = (typeof KINDS)[number];

/** What another program does to X. `C` is the contracts file under the entry (or the window's file), `S` the schema file. */
const OUTSIDE = [
  'drop the entry and C',
  'drop the entry and C',
  'drop the entry',
  'return the entry',
  'drop everything of X',
  'erase C',
  'C of Z',
  'drop the entry, C of Z',
  'drop the entry, C of a gone schema',
  'drop the entry, C is junk',
  'C without schemaId',
  'drop the entry, C is newer',
  'C as it was',
  'erase S',
  'S as it was',
  'S of a third schema',
  'S is junk',
  'S is newer',
] as const;

type Outside = (typeof OUTSIDE)[number];

interface Step {
  kind: Kind;
  /** Between two operations. */
  between?: Outside;
  /** Inside the operation: before which call, what. */
  mid: { n: number; act: Outside }[];
  failures: number[];
}
const draw = (rand: () => number): Step => {
  const pick = <T>(all: readonly T[]): T => all[Math.floor(rand() * all.length)]!;
  const mid: Step['mid'] = [];
  const many = rand();

  const countOf = () => {
    if (many < 0.35) {
      return 0;
    }

    if (many < 0.7) {
      return 1;
    }

    return 3;
  };

  const count = countOf();

  for (let i = 0; i < count; i += 1) {
    mid.push({ n: 1 + Math.floor(rand() * 11), act: pick(OUTSIDE) });
  }

  return {
    kind: pick(KINDS),
    between: rand() < 0.3 ? pick(OUTSIDE) : undefined,
    mid,
    failures: rand() < 0.2 ? [1 + Math.floor(rand() * 11)] : [],
  };
};

const keysIn = (content: string | null): { id?: string; schemaId?: string } => {
  try {
    return (JSON.parse(content ?? '') ?? {}) as never;
  } catch {
    return {};
  }
};

const entriesIn = (content: string | null): RawEntry[] =>
  (JSON.parse(content!) as { schemas: RawEntry[] }).schemas;

const GONE = text(contractsOf('sch_gone', '/gone'));
const NEWER = text({ ...contractsOf('sch_gone'), formatVersion: 99 });

async function outside(w: World, act: Outside, one: Window): Promise<void> {
  const all = await w.entries();
  const schema = all.find((e) => e.id === X.id)?.file ?? one.fileOf(X.id)!;
  const contracts = contractsFileOf(schema);
  const erase = async (file: string) => ((await w.has(file)) ? w.remove(file) : undefined);
  const dropEntry = () => w.edit((list) => list.filter((e) => e.id !== X.id));

  switch (act) {
    case 'drop the entry':
      return dropEntry();
    case 'drop the entry and C':
      await dropEntry();

      return erase(contracts);
    case 'return the entry':
      // no entry names the file of another: a second window would not do that either
      if (all.some((e) => e.id === X.id || e.file === schema)) {
        return;
      }

      return w.edit((list) => [...list, { id: X.id, file: schema, name: X.name }]);
    case 'drop everything of X':
      await dropEntry();
      await erase(schema);

      return erase(contracts);
    case 'erase C':
      return erase(contracts);
    case 'C of Z':
      return w.put(contracts, text(contractsOf(Z.id, '/z put there')));
    case 'drop the entry, C of Z':
      await dropEntry();

      return w.put(contracts, text(contractsOf(Z.id, '/z put there')));
    case 'drop the entry, C of a gone schema':
      await dropEntry();

      return w.put(contracts, GONE);
    case 'drop the entry, C is junk':
      await dropEntry();

      return w.put(contracts, '<<<<<<< HEAD');
    case 'C without schemaId':
      return w.put(contracts, '{"formatVersion": 1, "edges": {}}');
    case 'drop the entry, C is newer':
      await dropEntry();

      return w.put(contracts, NEWER);
    case 'C as it was':
      return w.put(contracts, text(contractsOf(X.id)));
    case 'erase S':
      return erase(schema);
    case 'S as it was':
      return w.put(schema, text(schemaOf(X.id, X.name)));
    case 'S of a third schema':
      return w.put(schema, text(schemaOf('sch_third', 'third')));
    case 'S is junk':
      return w.put(schema, '<<<<<<< HEAD');
    case 'S is newer':
      return w.put(schema, text({ ...schemaOf(X.id, X.name), formatVersion: 99 }));
  }
}

interface Said {
  ok: boolean;
  isLost?: true;
  restored?: string[];
  isWritten?: boolean;
  isRepeated?: true;
  error?: { code: string; isSchemaLost?: true; isSchemaWritten?: true; hasSchemaMoved?: true };
}
type Counts = Record<string, number>;

const isC = (path: string) => path.endsWith('.contracts.json');
const isBak = (path: string) => path.endsWith('.bak.json');
const last = <T>(all: readonly T[]): T | undefined => all[all.length - 1];

/** What is wrong with one operation, or null. `isInDoubt`: a refusal before it left the base in doubt (G-39). */
function judge(
  w: World,
  kind: Kind,
  r: Said,
  events: readonly Event[],
  own: ReadonlySet<string>,
  files: ReadonlyMap<string, string>,
  doubted: boolean,
  created: string | undefined,
  counts: Counts,
): string | null {
  const note = (key: string) => (counts[key] = (counts[key] ?? 0) + 1);
  const manifest = w.path('project.json');
  const mine = events.filter((e) => e.who === 'window');
  const theirs = events.filter((e) => e.who === 'outside');
  const reads = (path: string, from: number, to: number) =>
    mine.filter((e) => e.op.startsWith('read') && e.path === path && e.at > from && e.at < to);
  const wrote = mine.filter((e) => e.op.startsWith('write') && !e.failed);
  const start = events[0]?.at ?? 0;
  const ofContracts = kind === 'contracts' || kind === 'start over';
  const contracts = wrote.filter((e) => isC(e.path) && !isBak(e.path));
  const tries = mine.filter((e) => e.op === 'writeText' && isC(e.path));
  const stamps = wrote.filter((e) => e.path === manifest);
  const touchedAfter = (path: string, at: number) =>
    theirs.some((e) => e.path === path && e.at > at);

  // the number of writes and of calls is bounded: one repeat
  if (tries.length > (ofContracts ? 2 : 0)) {
    return `${tries.length} writes of contracts`;
  }

  if (stamps.length > 1) {
    return `${stamps.length} writes of project.json`;
  }

  if (mine.length > 40) {
    return `${mine.length} calls`;
  }

  // the file of the live Z is never written, moved or removed, wherever it lies; what this window did not write stays,
  // or is in a copy, once the window had to look at it
  for (const e of mine) {
    if (!['writeText', 'writeBytes', 'remove'].includes(e.op) || e.failed) {
      continue;
    }

    if (e.path === manifest || e.before === null || e.before === e.after) {
      continue;
    }

    if (isBak(e.path)) {
      return `the copy ${e.path} was changed`;
    }

    const { id, schemaId } = keysIn(e.before);
    const owner = isC(e.path) ? schemaId : id;
    const seen = last(reads(e.path, start - 1, e.at).filter((x) => !x.failed));
    const changed = last(theirs.filter((x) => x.path === e.path && x.at < e.at))?.at ?? 0;
    // it was put there after the last look: Р-23, nothing sees it
    const raced = seen !== undefined && changed > seen.at;

    if (isC(e.path) && e.op === 'writeText') {
      const nth = tries.findIndex((t) => t.at === e.at);
      const from = nth === 0 ? start - 1 : tries[nth - 1]!.at;
      const must = nth > 0 || doubted;
      const looked = reads(e.path, from, e.at).some((x) => !x.failed);

      if (must && !looked) {
        return `write ${nth + 1} of ${e.path} without a look at it`;
      }

      // the first write of a window that knows its file does not look: the limit named in Р-23 (G-39)
      if (!looked) {
        continue;
      }
    }

    if (raced || owner === X.id || own.has(e.before)) {
      continue;
    }

    if (kind === 'save Z' || kind === 'rename Z') {
      if (owner !== Z.id) {
        return `${kind} changed ${e.path} of ${owner}`;
      }

      continue;
    }

    if (kind === 'delete D') {
      if (owner !== D.id) {
        return `${kind} removed ${e.path} of ${owner}`;
      }

      continue;
    }

    // "Start over" is the answer of the user to "this is the file of another schema": its first pass copies and replaces
    const answered = kind === 'start over' && e.at === tries[0]?.at;

    if (owner === Z.id && !answered) {
      return `${e.path} of the live Z was changed`;
    }

    // the schema file that does not say whose it is is written over under its entry (FR-11 of SSD-789)
    if (!isC(e.path) && owner === undefined) {
      continue;
    }

    const copied = [...files].some(([p, t]) => isBak(p) && t === e.before);

    if (!copied) {
      return `${e.path} of ${owner} is lost`;
    }

    note('copied');
  }

  for (const e of tries) {
    const nth = tries.indexOf(e);

    if (nth === 0 && !doubted) {
      continue;
    }

    const from = nth === 0 ? start - 1 : tries[nth - 1]!.at;

    if (!reads(e.path, from, e.at).some((x) => !x.failed)) {
      return `write ${nth + 1} of ${e.path} without a look at it`;
    }
  }

  const stamp = stamps[0];
  const lastRead = last(
    mine.filter((e) => e.op === 'readText' && e.path === manifest && !e.failed),
  );
  // SSD-877, G-18: the save put x.json where its own last look found nothing, or listed nothing: the contracts follow
  const sheet =
    kind === 'save' ? last(wrote.filter((e) => keysIn(e.after).id === X.id)) : undefined;
  const pass = last(
    mine.filter((e) => e.path === manifest && e.op === 'readText' && e.at < (sheet?.at ?? 0)),
  );
  const filled =
    sheet !== undefined && (last(reads(sheet.path, pass!.at, sheet.at))?.before ?? null) === null;
  const copies = wrote.filter((e) => isBak(e.path)).map((e) => e.after);

  if (new Set(copies).size !== copies.length) {
    // K-13, G-44
    return 'two copies of the same bytes';
  }

  if (r.ok && kind === 'contracts' && r.isLost === true && stamp === undefined) {
    // G-26, the one success without project.json: no x.json (with an entry or not, SSD-877), and the contracts of X
    // were at the path
    if (lastRead === undefined) {
      return 'lost without a look at project.json';
    }

    if ('restored' in r) {
      return 'lost, and something came back';
    }

    const w2 = last(contracts);

    if (w2 === undefined) {
      return 'lost, and nothing was written';
    }

    const schema = w2.path.replace('.contracts.json', '.json');

    if (last(reads(schema, start - 1, w2.at))?.before !== null) {
      return 'lost, but the schema file was seen';
    }

    // another file may lie there by the next look: that one is copied, as everywhere
    const looks = reads(w2.path, lastRead.at, w2.at).filter((e) => !e.failed);

    if (!looks.some((e) => keysIn(e.before).schemaId === X.id)) {
      return 'lost, and the contracts of X were not seen at the path';
    }

    if (!touchedAfter(w2.path, w2.at) && files.get(w2.path) !== w2.after) {
      return 'lost, and the contracts are not there';
    }

    note('written beside a schema that is gone');
  } else if (r.ok) {
    if (stamp === undefined || lastRead === undefined) {
      return 'accepted without project.json';
    }

    // `restored` is what the write brought back, against the file it had read
    const had = new Set(entriesIn(lastRead.after).map((e) => e.id));
    const now = entriesIn(stamp.after).map((e) => e.id);
    const back = now.filter((id) => !had.has(id) && id !== created);

    if (filled && !back.includes(X.id)) {
      back.push(X.id);
      note('x.json was put under a whole entry');
    }

    if (JSON.stringify(r.restored ?? []) !== JSON.stringify(back)) {
      return `restored says ${r.restored?.join()}, the disk ${back.join()}`;
    }

    if ('restored' in r && back.length === 0) {
      return 'an empty restored';
    }

    if (back.includes(X.id)) {
      note('X came back');
    }

    if (kind === 'save' || ofContracts) {
      const entry = entriesIn(stamp.after).find((e) => e.id === X.id);

      if (entry === undefined) {
        return 'accepted, but there is no entry of X';
      }

      if (ofContracts) {
        const path = w.path(contractsFileOf(entry.file));
        const w2 = last(contracts)!;
        const there = files.get(path) ?? null;
        const check = last(reads(path, lastRead.at, stamp.at));

        if (!touchedAfter(w2.path, w2.at)) {
          if (path !== w2.path || there !== w2.after) {
            return 'accepted, the contracts are not there';
          }
        } else if (had.has(X.id)) {
          note('limit: the entry was whole');
        } else if (check === undefined) {
          return 'the entry came back without a look at the contracts';
        } else if (check.failed) {
          note('the check could not be read');
        } else if (touchedAfter(path, check.at)) {
          note('limit: after the check');
        } else if (there !== w2.after) {
          // K-11
          return `the entry is back, the contracts are not`;
        }

        if (tries.length === 2) {
          note('saved by the repeat');
        }

        const missing = !had.has(X.id) && check === undefined;

        if (missing) {
          return 'no check of the contracts';
        }

        if (had.has(X.id) && check !== undefined) {
          return 'a check though the entry was there';
        }
      }
    }
  } else {
    if ('restored' in r || 'isLost' in r) {
      return 'signs of a success in a refusal';
    }

    if (stamp !== undefined) {
      return 'refused, but project.json was written';
    }

    // a repeat answers for itself: one that stopped before it wrote says that the file has moved instead
    const stopped =
      r.error!.hasSchemaMoved === true &&
      wrote.filter((e) => keysIn(e.after).id === X.id).length < 2;

    if (filled && stopped) {
      note('the repeat stopped before x.json');
    } else if (filled && r.error!.isSchemaLost !== true) {
      return 'x.json was put where there was none, and the refusal does not say so';
    }

    if (filled) {
      note('x.json was put, and refused');
    }

    if (ofContracts) {
      const w2 = last(contracts);
      const path = w2?.path ?? '';
      const there = w2 !== undefined && files.get(path) === w2.after;

      if (r.isWritten === undefined) {
        return 'a refusal without `written`';
      }

      if (r.isWritten && !there && !touchedAfter(path, w2?.at ?? 0)) {
        return 'said to be written, not on the disk';
      }

      if (r.isWritten && w2 === undefined) {
        return 'said to be written, never was';
      }

      if (!r.isWritten && there && r.isRepeated !== true) {
        return 'the first pass wrote, and said it did not';
      }

      if (r.isRepeated) {
        // SSD-864: after a repeat the answer is what lies on the disk
        const { is } = writtenBy(events, files, w.dir, X.id, kind === 'contracts');

        if (is === undefined) {
          note('changed after the last look');
        } else if (r.isWritten !== is) {
          return `written is ${r.isWritten}, the disk says ${is}`;
        } else {
          note(`repeat refused: written ${is}`);
        }
      }

      if (r.isRepeated) {
        note(`repeat refused: ${r.error!.code}`);
      }

      if ((r.isRepeated === true) !== (tries.length === 2 || again(mine, manifest))) {
        return `repeated is ${r.isRepeated}`;
      }
    }
  }

  // `isLost`: the entry was not there and x.json was not of X, by what the operation itself read last of both; for the
  // contracts also when there is no x.json at all (SSD-877)
  if ((kind === 'save' || ofContracts) && theirs.length === 0 && mine.every((e) => !e.failed)) {
    const first = mine.find((e) => e.path === manifest)!;
    const gone = !entriesIn(first.before).some((e) => e.id === X.id);
    const file = mine.find((e) => e.op === 'readBytes' && !isC(e.path));
    const owner = keysIn(file?.before ?? null).id;
    const lost =
      (gone && owner !== X.id) || (ofContracts && file !== undefined && file.before === null);
    const said = r.ok ? r.isLost === true : r.error!.isSchemaLost === true;
    const silent = !r.ok && ['io', 'newer_version'].includes(r.error!.code);

    if (said !== lost && !(lost && silent)) {
      return `lost is ${said}, the disk says ${lost}`;
    }

    if (lost) {
      note(r.ok ? 'lost, saved' : 'lost, refused');
    }
  }

  return null;
}

/** The operation read project.json for its place a second time: more than the place and the stamp of one pass. */
const again = (mine: readonly Event[], manifest: string): boolean =>
  mine.filter((e) => e.op === 'readText' && e.path === manifest).length > 2;

async function run(steps: readonly Step[], counts: Counts): Promise<string | null> {
  const inner = new MemoryStorage();

  await inner.mkdir('/work');
  const w = await makeWorld(inner, '/work', [X, Z, D]);
  const { project } = await w.open();
  const st = new Meddler(inner, w.dir);
  const one = new Window(new Tap(st), project);
  const own = new Set<string>();
  let base: ContractsBase = one.ours(X.id);
  let doubted = false;

  for (const [i, step] of steps.entries()) {
    st.arm([], []);

    if (step.between !== undefined) {
      await outside(w, step.between, one);
    }

    const from = st.events.length;

    st.arm(
      step.mid.map(({ n, act }) => [n, () => outside(w, act, one)] as const) as never,
      step.failures,
    );
    let r: Said;
    let created: string | undefined;

    switch (step.kind) {
      case 'contracts':
        r = (await one.contracts(X.id, `/m${i}`, base)) as never;
        break;
      case 'start over':
        r = (await one.startOver(X.id)) as never;
        break;
      case 'save':
        r = (await one.save(X.id, `m${i}`)) as never;
        break;
      case 'save Z':
        r = (await one.save(Z.id, `m${i}`)) as never;
        break;
      case 'rename Z':
        r = (await one.rename(Z.id, `z${i}`)) as never;
        break;
      case 'create': {
        const made = await one.create(i % 2 === 0 ? 'x' : 'new');

        if (made.ok) {
          created = made.value.schema.id;
        }

        r = made as never;
        break;
      }

      case 'delete D':
        r = (await one.drop(D.id)) as never;
        break;
    }

    const events = st.events.slice(from);

    for (const e of events) {
      if (e.who === 'window' && e.op === 'writeText') {
        own.add(e.after!);
      }
    }

    // "Start over" is not told what the window knows; its own first pass always reads
    const wrong = judge(
      w,
      step.kind,
      r,
      events,
      own,
      await st.files(),
      step.kind === 'contracts' && doubted,
      created,
      counts,
    );

    if (wrong !== null) {
      return `step ${i} (${step.kind}, ${JSON.stringify(r)}): ${wrong}`;
    }

    counts[step.kind] = (counts[step.kind] ?? 0) + 1;

    // the session, by the decisions K-4 and K-12: `ours` after a write, `unsure` after a mismatch, a path given away or a
    // refused repeat, one that says "written" as well (SSD-864, G-10)
    if (step.kind === 'contracts') {
      if (r.ok || (r.isWritten && !r.isRepeated)) {
        base = one.ours(X.id);
        doubted = false;
      } else if (
        ['schema_mismatch', 'contracts_path_conflict'].includes(r.error!.code) ||
        r.isRepeated
      ) {
        base = { kind: 'unsure' };
        doubted = true;
        counts['in doubt'] = (counts['in doubt'] ?? 0) + 1;
      }
    }
  }

  return null;
}

/** The same failure with as few steps and as little done to them as can be. */
async function shorten(steps: Step[]): Promise<{ steps: Step[]; why: string }> {
  let best = steps;
  let why = (await run(best, {}))!;

  for (let changed = true; changed;) {
    changed = false;
    const tries: Step[][] = best.flatMap((step, i) => [
      best.filter((_, k) => k !== i),
      ...step.mid.map((_, m) => best.with(i, { ...step, mid: step.mid.filter((_, k) => k !== m) })),
      ...(step.failures.length ? [best.with(i, { ...step, failures: [] })] : []),
      ...(step.between ? [best.with(i, { ...step, between: undefined })] : []),
    ]);

    for (const shorter of tries) {
      const again = await run(shorter, {});

      if (again === null) {
        continue;
      }

      [best, why, changed] = [shorter, again, true];
      break;
    }
  }

  return { steps: best, why };
}

const RUNS = Number(process.env.ACC_RUNS ?? 4000);

it(`${RUNS} random runs keep every rule`, async () => {
  const rand = mulberry32(Number(process.env.ACC_SEED ?? 20261225));
  const counts: Counts = {};

  for (let n = 0; n < RUNS; n += 1) {
    const steps = Array.from({ length: 7 }, () => draw(rand));

    if ((await run(steps, counts)) !== null) {
      const { steps: short, why } = await shorten(steps);

      expect.fail(`run ${n}: ${why}\n${JSON.stringify(short, null, 1)}`);
    }
  }

  if (process.env.ACC_COUNTS) {
    expect.fail(JSON.stringify(counts, null, 1));
  }

  // the runs reached what they are for
  for (const [key, least] of [
    ['saved by the repeat', 100],
    ['X came back', 1000],
    ['copied', 5],
    ['in doubt', 300],
    ['repeat refused: io', 10],
    ['repeat refused: written true', 30],
    ['repeat refused: written false', 30],
    ['repeat refused: schema_mismatch', 30],
    ['repeat refused: newer_version', 10],
    ['the check could not be read', 3],
    ['lost, saved', 100],
    ['written beside a schema that is gone', 20],
    ['lost, refused', 300],
    ['x.json was put under a whole entry', 100],
    ['x.json was put, and refused', 20],
  ] as const) {
    expect(counts[key] ?? 0, key).toBeGreaterThanOrEqual(least);
  }
}, 120_000);
