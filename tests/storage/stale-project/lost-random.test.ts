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
import {
  SCHEMA_D,
  Tap,
  Window,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  makeWorld,
  schemaOf,
  toJsonText,
} from './support';
import type { RawEntry, World } from './support';

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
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
  mid: { callNumber: number; act: Outside }[];
  failures: number[];
}

function draw(random: () => number): Step {
  const pick = <Item>(all: readonly Item[]): Item => all[Math.floor(random() * all.length)]!;
  const mid: Step['mid'] = [];
  const many = random();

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
    mid.push({ callNumber: 1 + Math.floor(random() * 11), act: pick(OUTSIDE) });
  }

  return {
    kind: pick(KINDS),
    between: random() < 0.3 ? pick(OUTSIDE) : undefined,
    mid,
    failures: random() < 0.2 ? [1 + Math.floor(random() * 11)] : [],
  };
}

function keysIn(content: string | null): { id?: string; schemaId?: string } {
  try {
    return (JSON.parse(content ?? '') ?? {}) as never;
  } catch {
    return {};
  }
}

function entriesIn(content: string | null): RawEntry[] {
  return (JSON.parse(content!) as { schemas: RawEntry[] }).schemas;
}

const GONE = toJsonText(contractsOf('sch_gone', '/gone'));
const NEWER = toJsonText({ ...contractsOf('sch_gone'), formatVersion: 99 });

async function outside(world: World, act: Outside, one: Window): Promise<void> {
  const all = await world.entries();
  const schema =
    all.find((listedEntry) => listedEntry.id === SCHEMA_X.id)?.file ?? one.fileOf(SCHEMA_X.id)!;
  const contracts = contractsFileOf(schema);
  const erase = async (file: string) => ((await world.has(file)) ? world.remove(file) : undefined);
  const dropEntry = () =>
    world.edit((list) => list.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));

  switch (act) {
    case 'drop the entry':
      return dropEntry();
    case 'drop the entry and C':
      await dropEntry();

      return erase(contracts);
    case 'return the entry':
      // no entry names the file of another: a second window would not do that either
      if (
        all.some((listedEntry) => listedEntry.id === SCHEMA_X.id || listedEntry.file === schema)
      ) {
        return;
      }

      return world.edit((list) => [
        ...list,
        { id: SCHEMA_X.id, file: schema, name: SCHEMA_X.name },
      ]);
    case 'drop everything of X':
      await dropEntry();
      await erase(schema);

      return erase(contracts);
    case 'erase C':
      return erase(contracts);
    case 'C of Z':
      return world.put(contracts, toJsonText(contractsOf(SCHEMA_Z.id, '/z put there')));
    case 'drop the entry, C of Z':
      await dropEntry();

      return world.put(contracts, toJsonText(contractsOf(SCHEMA_Z.id, '/z put there')));
    case 'drop the entry, C of a gone schema':
      await dropEntry();

      return world.put(contracts, GONE);
    case 'drop the entry, C is junk':
      await dropEntry();

      return world.put(contracts, '<<<<<<< HEAD');
    case 'C without schemaId':
      return world.put(contracts, '{"formatVersion": 1, "edges": {}}');
    case 'drop the entry, C is newer':
      await dropEntry();

      return world.put(contracts, NEWER);
    case 'C as it was':
      return world.put(contracts, toJsonText(contractsOf(SCHEMA_X.id)));
    case 'erase S':
      return erase(schema);
    case 'S as it was':
      return world.put(schema, toJsonText(schemaOf(SCHEMA_X.id, SCHEMA_X.name)));
    case 'S of a third schema':
      return world.put(schema, toJsonText(schemaOf('sch_third', 'third')));
    case 'S is junk':
      return world.put(schema, '<<<<<<< HEAD');
    case 'S is newer':
      return world.put(
        schema,
        toJsonText({ ...schemaOf(SCHEMA_X.id, SCHEMA_X.name), formatVersion: 99 }),
      );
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

function isContractsPath(path: string) {
  return path.endsWith('.contracts.json');
}

function isBackup(path: string) {
  return path.endsWith('.bak.json');
}

function last<Item>(all: readonly Item[]): Item | undefined {
  return all[all.length - 1];
}

/** What is wrong with one operation, or null. `isInDoubt`: a refusal before it left the base in doubt (G-39). */
function judge(
  world: World,
  kind: Kind,
  otherSaid: Said,
  events: readonly Event[],
  own: ReadonlySet<string>,
  files: ReadonlyMap<string, string>,
  doubted: boolean,
  created: string | undefined,
  counts: Counts,
): string | null {
  const note = (key: string) => {
    counts[key] = (counts[key] ?? 0) + 1;

    return counts[key];
  };

  const manifest = world.path('project.json');
  const mine = events.filter((event) => event.who === 'window');
  const theirs = events.filter((event) => event.who === 'outside');
  const reads = (path: string, from: number, to: number) =>
    mine.filter(
      (event) =>
        event.op.startsWith('read') && event.path === path && event.at > from && event.at < to,
    );
  const wrote = mine.filter((event) => event.op.startsWith('write') && !event.failed);
  const start = events[0]?.at ?? 0;
  const ofContracts = kind === 'contracts' || kind === 'start over';
  const contracts = wrote.filter((event) => isContractsPath(event.path) && !isBackup(event.path));
  const tries = mine.filter((event) => event.op === 'writeText' && isContractsPath(event.path));
  const stamps = wrote.filter((event) => event.path === manifest);
  const touchedAfter = (path: string, at: number) =>
    theirs.some((event) => event.path === path && event.at > at);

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
  for (const event of mine) {
    if (!['writeText', 'writeBytes', 'remove'].includes(event.op) || event.failed) {
      continue;
    }

    if (event.path === manifest || event.before === null || event.before === event.after) {
      continue;
    }

    if (isBackup(event.path)) {
      return `the copy ${event.path} was changed`;
    }

    const { id, schemaId } = keysIn(event.before);
    const owner = isContractsPath(event.path) ? schemaId : id;
    const seen = last(reads(event.path, start - 1, event.at).filter((read) => !read.failed));
    const changed =
      last(theirs.filter((read) => read.path === event.path && read.at < event.at))?.at ?? 0;
    // it was put there after the last look: Р-23, nothing sees it
    const raced = seen !== undefined && changed > seen.at;

    if (isContractsPath(event.path) && event.op === 'writeText') {
      const nth = tries.findIndex((attempt) => attempt.at === event.at);
      const from = nth === 0 ? start - 1 : tries[nth - 1]!.at;
      const must = nth > 0 || doubted;
      const looked = reads(event.path, from, event.at).some((read) => !read.failed);

      if (must && !looked) {
        return `write ${nth + 1} of ${event.path} without a look at it`;
      }

      // the first write of a window that knows its file does not look: the limit named in Р-23 (G-39)
      if (!looked) {
        continue;
      }
    }

    if (raced || owner === SCHEMA_X.id || own.has(event.before)) {
      continue;
    }

    if (kind === 'save Z' || kind === 'rename Z') {
      if (owner !== SCHEMA_Z.id) {
        return `${kind} changed ${event.path} of ${owner}`;
      }

      continue;
    }

    if (kind === 'delete D') {
      if (owner !== SCHEMA_D.id) {
        return `${kind} removed ${event.path} of ${owner}`;
      }

      continue;
    }

    // "Start over" is the answer of the user to "this is the file of another schema": its first pass copies and replaces
    const answered = kind === 'start over' && event.at === tries[0]?.at;

    if (owner === SCHEMA_Z.id && !answered) {
      return `${event.path} of the live Z was changed`;
    }

    // the schema file that does not say whose it is is written over under its entry (FR-11 of SSD-789)
    if (!isContractsPath(event.path) && owner === undefined) {
      continue;
    }

    const copied = [...files].some(([file, text]) => isBackup(file) && text === event.before);

    if (!copied) {
      return `${event.path} of ${owner} is lost`;
    }

    note('copied');
  }

  for (const event of tries) {
    const nth = tries.indexOf(event);

    if (nth === 0 && !doubted) {
      continue;
    }

    const from = nth === 0 ? start - 1 : tries[nth - 1]!.at;

    if (!reads(event.path, from, event.at).some((read) => !read.failed)) {
      return `write ${nth + 1} of ${event.path} without a look at it`;
    }
  }

  const stamp = stamps[0];
  const lastRead = last(
    mine.filter((event) => event.op === 'readText' && event.path === manifest && !event.failed),
  );
  // SSD-877, G-18: the save put x.json where its own last look found nothing, or listed nothing: the contracts follow
  const sheet =
    kind === 'save'
      ? last(wrote.filter((event) => keysIn(event.after).id === SCHEMA_X.id))
      : undefined;
  const pass = last(
    mine.filter(
      (event) => event.path === manifest && event.op === 'readText' && event.at < (sheet?.at ?? 0),
    ),
  );
  const filled =
    sheet !== undefined && (last(reads(sheet.path, pass!.at, sheet.at))?.before ?? null) === null;
  const copies = wrote.filter((event) => isBackup(event.path)).map((event) => event.after);

  if (new Set(copies).size !== copies.length) {
    // K-13, G-44
    return 'two copies of the same bytes';
  }

  if (otherSaid.ok && kind === 'contracts' && otherSaid.isLost === true && stamp === undefined) {
    // G-26, the one success without project.json: no x.json (with an entry or not, SSD-877), and the contracts of X
    // were at the path
    if (lastRead === undefined) {
      return 'lost without a look at project.json';
    }

    if ('restored' in otherSaid) {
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
    const looks = reads(w2.path, lastRead.at, w2.at).filter((event) => !event.failed);

    if (!looks.some((event) => keysIn(event.before).schemaId === SCHEMA_X.id)) {
      return 'lost, and the contracts of X were not seen at the path';
    }

    if (!touchedAfter(w2.path, w2.at) && files.get(w2.path) !== w2.after) {
      return 'lost, and the contracts are not there';
    }

    note('written beside a schema that is gone');
  } else if (otherSaid.ok) {
    if (stamp === undefined || lastRead === undefined) {
      return 'accepted without project.json';
    }

    // `restored` is what the write brought back, against the file it had read
    const had = new Set(entriesIn(lastRead.after).map((listedEntry) => listedEntry.id));
    const now = entriesIn(stamp.after).map((listedEntry) => listedEntry.id);
    const back = now.filter((id) => !had.has(id) && id !== created);

    if (filled && !back.includes(SCHEMA_X.id)) {
      back.push(SCHEMA_X.id);
      note('x.json was put under a whole entry');
    }

    if (JSON.stringify(otherSaid.restored ?? []) !== JSON.stringify(back)) {
      return `restored says ${otherSaid.restored?.join()}, the disk ${back.join()}`;
    }

    if ('restored' in otherSaid && back.length === 0) {
      return 'an empty restored';
    }

    if (back.includes(SCHEMA_X.id)) {
      note('X came back');
    }

    if (kind === 'save' || ofContracts) {
      const entry = entriesIn(stamp.after).find((listedEntry) => listedEntry.id === SCHEMA_X.id);

      if (entry === undefined) {
        return 'accepted, but there is no entry of X';
      }

      if (ofContracts) {
        const path = world.path(contractsFileOf(entry.file));
        const w2 = last(contracts)!;
        const there = files.get(path) ?? null;
        const check = last(reads(path, lastRead.at, stamp.at));

        if (!touchedAfter(w2.path, w2.at)) {
          if (path !== w2.path || there !== w2.after) {
            return 'accepted, the contracts are not there';
          }
        } else if (had.has(SCHEMA_X.id)) {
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

        const missing = !had.has(SCHEMA_X.id) && check === undefined;

        if (missing) {
          return 'no check of the contracts';
        }

        if (had.has(SCHEMA_X.id) && check !== undefined) {
          return 'a check though the entry was there';
        }
      }
    }
  } else {
    if ('restored' in otherSaid || 'isLost' in otherSaid) {
      return 'signs of a success in a refusal';
    }

    if (stamp !== undefined) {
      return 'refused, but project.json was written';
    }

    // a repeat answers for itself: one that stopped before it wrote says that the file has moved instead
    const stopped =
      otherSaid.error!.hasSchemaMoved === true &&
      wrote.filter((event) => keysIn(event.after).id === SCHEMA_X.id).length < 2;

    if (filled && stopped) {
      note('the repeat stopped before x.json');
    } else if (filled && otherSaid.error!.isSchemaLost !== true) {
      return 'x.json was put where there was none, and the refusal does not say so';
    }

    if (filled) {
      note('x.json was put, and refused');
    }

    if (ofContracts) {
      const w2 = last(contracts);
      const path = w2?.path ?? '';
      const there = w2 !== undefined && files.get(path) === w2.after;

      if (otherSaid.isWritten === undefined) {
        return 'a refusal without `written`';
      }

      if (otherSaid.isWritten && !there && !touchedAfter(path, w2?.at ?? 0)) {
        return 'said to be written, not on the disk';
      }

      if (otherSaid.isWritten && w2 === undefined) {
        return 'said to be written, never was';
      }

      if (!otherSaid.isWritten && there && otherSaid.isRepeated !== true) {
        return 'the first pass wrote, and said it did not';
      }

      if (otherSaid.isRepeated) {
        // SSD-864: after a repeat the answer is what lies on the disk
        const { is } = writtenBy(events, files, world.dir, SCHEMA_X.id, kind === 'contracts');

        if (is === undefined) {
          note('changed after the last look');
        } else if (otherSaid.isWritten !== is) {
          return `written is ${otherSaid.isWritten}, the disk says ${is}`;
        } else {
          note(`repeat refused: written ${is}`);
        }
      }

      if (otherSaid.isRepeated) {
        note(`repeat refused: ${otherSaid.error!.code}`);
      }

      if ((otherSaid.isRepeated === true) !== (tries.length === 2 || isRepeated(mine, manifest))) {
        return `repeated is ${otherSaid.isRepeated}`;
      }
    }
  }

  // `isLost`: the entry was not there and x.json was not of X, by what the operation itself read last of both; for the
  // contracts also when there is no x.json at all (SSD-877)
  if (
    (kind === 'save' || ofContracts) &&
    theirs.length === 0 &&
    mine.every((event) => !event.failed)
  ) {
    const first = mine.find((event) => event.path === manifest)!;
    const gone = !entriesIn(first.before).some((listedEntry) => listedEntry.id === SCHEMA_X.id);
    const file = mine.find((event) => event.op === 'readBytes' && !isContractsPath(event.path));
    const owner = keysIn(file?.before ?? null).id;
    const lost =
      (gone && owner !== SCHEMA_X.id) ||
      (ofContracts && file !== undefined && file.before === null);
    const said = otherSaid.ok ? otherSaid.isLost === true : otherSaid.error!.isSchemaLost === true;
    const silent = !otherSaid.ok && ['io', 'newer_version'].includes(otherSaid.error!.code);

    if (said !== lost && !(lost && silent)) {
      return `lost is ${said}, the disk says ${lost}`;
    }

    if (lost) {
      note(otherSaid.ok ? 'lost, saved' : 'lost, refused');
    }
  }

  return null;
}

/** The operation read project.json for its place a second time: more than the place and the stamp of one pass. */
function isRepeated(mine: readonly Event[], manifest: string): boolean {
  return mine.filter((event) => event.op === 'readText' && event.path === manifest).length > 2;
}

async function run(steps: readonly Step[], counts: Counts): Promise<string | null> {
  const inner = new MemoryStorage();

  await inner.mkdir('/work');
  const world = await makeWorld(inner, '/work', [SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
  const { project } = await world.open();
  const meddler = new Meddler(inner, world.dir);
  const one = new Window(new Tap(meddler), project);
  const own = new Set<string>();
  let base: ContractsBase = one.ours(SCHEMA_X.id);
  let doubted = false;

  for (const [i, step] of steps.entries()) {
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
    let otherSaid: Said;
    let created: string | undefined;

    switch (step.kind) {
      case 'contracts':
        otherSaid = (await one.contracts(SCHEMA_X.id, `/m${i}`, base)) as never;
        break;
      case 'start over':
        otherSaid = (await one.startOver(SCHEMA_X.id)) as never;
        break;
      case 'save':
        otherSaid = (await one.save(SCHEMA_X.id, `m${i}`)) as never;
        break;
      case 'save Z':
        otherSaid = (await one.save(SCHEMA_Z.id, `m${i}`)) as never;
        break;
      case 'rename Z':
        otherSaid = (await one.rename(SCHEMA_Z.id, `z${i}`)) as never;
        break;
      case 'create': {
        const made = await one.create(i % 2 === 0 ? 'x' : 'new');

        if (made.ok) {
          created = made.value.schema.id;
        }

        otherSaid = made as never;
        break;
      }

      case 'delete D':
        otherSaid = (await one.drop(SCHEMA_D.id)) as never;
        break;
    }

    const events = meddler.events.slice(from);

    for (const event of events) {
      if (event.who === 'window' && event.op === 'writeText') {
        own.add(event.after!);
      }
    }

    // "Start over" is not told what the window knows; its own first pass always reads
    const wrong = judge(
      world,
      step.kind,
      otherSaid,
      events,
      own,
      await meddler.files(),
      step.kind === 'contracts' && doubted,
      created,
      counts,
    );

    if (wrong !== null) {
      return `step ${i} (${step.kind}, ${JSON.stringify(otherSaid)}): ${wrong}`;
    }

    counts[step.kind] = (counts[step.kind] ?? 0) + 1;

    // the session, by the decisions K-4 and K-12: `ours` after a write, `unsure` after a mismatch, a path given away or a
    // refused repeat, one that says "written" as well (SSD-864, G-10)
    if (step.kind === 'contracts') {
      if (otherSaid.ok || (otherSaid.isWritten && !otherSaid.isRepeated)) {
        base = one.ours(SCHEMA_X.id);
        doubted = false;
      } else if (
        ['schema_mismatch', 'contracts_path_conflict'].includes(otherSaid.error!.code) ||
        otherSaid.isRepeated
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
      best.filter((_, index) => index !== i),
      ...step.mid.map((_, index) =>
        best.with(i, { ...step, mid: step.mid.filter((_, position) => position !== index) }),
      ),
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
  const random = mulberry32(Number(process.env.ACC_SEED ?? 20261225));
  const counts: Counts = {};

  for (let index = 0; index < RUNS; index += 1) {
    const steps = Array.from({ length: 7 }, () => draw(random));

    if ((await run(steps, counts)) !== null) {
      const { steps: short, why } = await shorten(steps);

      expect.fail(`run ${index}: ${why}\n${JSON.stringify(short, null, 1)}`);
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
