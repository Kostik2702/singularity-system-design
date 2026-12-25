// @vitest-environment node
// SSD-789, part 1 (tester): random runs of actions that do not overlap in time. S-26 of the ticket (two windows), then
// three windows and another program that moves, swaps, drops, returns and reorders entries and files. What must hold is
// checked after every single action, on the files, without the application. A failure is cut down to the shortest run.
import { describe, expect, it } from 'vitest';
import { contractsFileOf, openProject } from '../../../src/storage/projects';
import type { ContractsBase } from '../../../src/storage/projects';
import { Tap, memoryWorld, contractsOf, markOf, ok, schemaOf, text } from './support';
import type { RawEntry, Window, World } from './support';

const SEED = 20261225;
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WINDOW_ACTIONS = ['create', 'save', 'rename', 'delete', 'contracts'] as const;
const MORE_WINDOW_ACTIONS = [...WINDOW_ACTIONS, 'start over', 'reopen'] as const;
const OUTSIDE = [
  'move',
  'swap',
  'swap, contracts stay',
  'drop the entry',
  'drop the entry and the files',
  'return the entry',
  'return the entry and the files',
  'reorder',
  'drop the file',
] as const;
type WindowKind = (typeof MORE_WINDOW_ACTIONS)[number];
type Kind = WindowKind | (typeof OUTSIDE)[number];
/** Everything random of an action is drawn before the run, so a run without some of its actions is still the same run. */
interface Action {
  kind: Kind;
  who: number;
  /** Which schema, by the place in the list of the actor. */
  which: number;
  other: number;
  name: string;
  /** What another program does inside the operation: right before its first write, or at its second read of project.json. */
  mid?: { act: Action; when: 'before' | 'after' };
}
const NAMES = ['x', 'x', 'x', 'y'];
const draw = (rand: () => number, kinds: readonly Kind[], windows: number): Action => {
  const pick = (n: number) => Math.floor(rand() * n);
  return {
    kind: kinds[pick(kinds.length)]!,
    who: pick(windows),
    which: pick(1000),
    other: pick(1000),
    name: NAMES[pick(NAMES.length)]!,
  };
};

type Snap = Record<string, string>;
const keysIn = (content: string | undefined): { id?: string; schemaId?: string } => {
  try {
    return JSON.parse(content ?? '') as never;
  } catch {
    return {};
  }
};
const entriesIn = (snap: Snap): RawEntry[] =>
  (JSON.parse(snap['project.json']!) as { schemas: RawEntry[] }).schemas;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const isBak = (name: string): boolean => name.endsWith('.bak.json');
const isC = (name: string): boolean => name.endsWith('.contracts.json');

interface Stats {
  done: Map<string, number>;
  refused: Map<string, number>;
  namesakes: number;
  lost: number;
  /** Operations that ended well after a repeat. */
  repeats: number;
}
const count = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

/** What is wrong with the project after an action of a window on the schema `target`; null when nothing is. */
function broken(
  before: Snap,
  after: Snap,
  did: {
    kind: WindowKind;
    target: string | undefined;
    ok: boolean;
    mark: string;
    name: string;
    over?: string;
    /** Another program was there in the middle: `before` is what it left. */
    mid?: boolean;
  },
  one: Window,
  bases: Map<string, ContractsBase>,
): string | null {
  const { kind, target, mark } = did;
  const was = entriesIn(before);
  const now = entriesIn(after);
  const files = now.map((e) => e.file.toLowerCase());
  if (new Set(files).size !== files.length) return `two entries of one file: ${files.join()}`;
  for (const e of now) {
    const inside = after[e.file];
    if (inside !== undefined && keysIn(inside).id !== e.id) return `${e.file} is not of ${e.id}`;
  }
  const listedIds = new Set(one.project.manifest.schemas.map((e) => e.id));
  const listed = one.project.manifest.schemas.map((e) => e.file.toLowerCase());
  if (new Set(listed).size !== listed.length) return `one file twice in the list: ${listed.join()}`;
  if (!did.ok && did.mid) {
    if (before['project.json'] !== after['project.json']) return `refused ${kind}, but written`;
    for (const [name, content] of Object.entries(before)) {
      const { id, schemaId } = keysIn(content);
      if ((id ?? schemaId) !== target && after[name] !== content)
        return `refused ${kind}, but ${name} changed`;
    }
    return null;
  }
  if (!did.ok) return same(before, after) ? null : `refused ${kind}, but the files changed`;

  // the schemas the action does not concern: entry and both files as they were
  for (const e of was) {
    if (e.id === target) continue;
    if (
      !same(
        now.find((n) => n.id === e.id),
        e,
      )
    )
      return `the entry of ${e.id} changed`;
  }
  const live = new Set(now.map((e) => e.id));
  for (const [name, content] of Object.entries(before)) {
    if (name === 'project.json' || after[name] === content) continue;
    const { id, schemaId } = keysIn(content);
    const owner = isC(name) ? schemaId : id;
    if (owner === target || isBak(name)) {
      if (isBak(name)) return `a copy changed: ${name}`;
      continue;
    }
    if (owner !== undefined && !live.has(owner) && isC(name)) continue; // the remnant of a deleted schema
    // SSD-777, rule 5: a deletion removes what is of no schema of project.json or of this window
    if (kind === 'delete' && !live.has(owner ?? '') && !listedIds.has(owner ?? '')) continue;
    // G-47: the path is the one the contracts were read from, so nothing is read before the write; that the files were
    // swapped under entries that did not change is SSD-829
    if (did.over === name) continue;
    const copied = Object.entries(after).some(
      ([n, c]) => isBak(n) && !(n in before) && c === content,
    );
    if (!copied) return `${name} of ${owner} is lost by "${kind}" of ${target}`;
  }
  for (const [name, content] of Object.entries(after)) {
    if (before[name] === content || name === 'project.json' || isBak(name)) continue;
    const { id, schemaId } = keysIn(content);
    if ((isC(name) ? schemaId : id) !== target) return `${name} written with another owner`;
  }
  const mine = now.find((e) => e.id === target);
  if (kind === 'delete') return mine === undefined ? null : 'deleted, but the entry is there';
  if (mine === undefined) return `${kind} accepted, but there is no entry`;
  if (kind === 'contracts') {
    const doc = after[contractsFileOf(mine.file)] ?? '';
    if (keysIn(doc).schemaId !== target || !doc.includes(mark))
      return 'accepted contracts are not there';
    return bases.has(target!) ? null : 'no base';
  }
  if (kind === 'start over') return null;
  const schema = after[mine.file];
  if (schema === undefined) return `${kind} accepted, but there is no file`;
  const parsed = JSON.parse(schema) as { name: string; nodes: { id: string; name: string }[] };
  if (kind === 'save' && markOf(parsed) !== mark) return 'the accepted edit is not under the entry';
  if (kind === 'rename' && (mine.name !== did.name || parsed.name !== did.name)) return 'two names';
  return null;
}

/** One run over a fresh project; the first thing that is wrong, or null. */
async function run(
  actions: readonly Action[],
  windows: number,
  stats?: Stats,
): Promise<string | null> {
  const w = await memoryWorld([
    { id: 'sch_x', name: 'x', file: 'schemas/x.json' },
    { id: 'sch_z', name: 'y', file: 'schemas/y.json' },
  ]);
  const ones = await Promise.all(Array.from({ length: windows }, () => w.open()));
  const bases = ones.map(() => new Map<string, ContractsBase>());
  const removed: { entry: RawEntry; files: Snap }[] = [];
  let fresh = 0;
  for (const [i, a] of actions.entries()) {
    let before = await w.snap();
    if ((OUTSIDE as readonly string[]).includes(a.kind)) {
      const did = await outside(w, a, removed, () => (fresh += 1));
      if (did && stats) count(stats.done, a.kind);
      continue;
    }
    const kind = a.kind as WindowKind;
    const one = ones[a.who]!;
    const known = bases[a.who]!;
    if (kind === 'reopen') {
      one.project = ok(await openProject(one.st, w.dir));
      known.clear();
      if (stats) count(stats.done, kind);
      continue;
    }
    const list = one.project.manifest.schemas;
    const id = list[a.which % Math.max(list.length, 1)]?.id;
    if (id === undefined && kind !== 'create') continue;
    const mark = `m${i}`;
    let mid = false;
    /** The file the operation was about to write when the program came in: it cannot know what lies there by then. */
    let racing: string | undefined;
    // one that did not run before belongs to an action that ended early
    one.st.forget();
    if (a.mid !== undefined && kind !== 'delete') {
      const { act, when } = a.mid;
      const enter = async (): Promise<void> => {
        const at = one.st.log[one.st.log.length - 1]!.path.slice(w.dir.length + 1);
        if (at === 'project.json' && when === 'before') return;
        mid = await outside(w, act, removed, () => (fresh += 1));
        if (when === 'before') racing = at;
        if (mid) before = await w.snap();
        if (mid && stats) count(stats.done, `mid ${act.kind}`);
      };
      if (when === 'before') one.st.before('writeText', '', 1, enter);
      else one.st.before('readText', 'project.json', 2, enter);
    }
    let target = id;
    let r: { ok: boolean };
    let over: string | undefined;
    if (kind === 'create') {
      const made = await one.create(a.name);
      if (made.ok) target = made.value.schema.id;
      r = made;
    } else if (kind === 'save') r = await one.save(id!, mark);
    else if (kind === 'rename') r = await one.rename(id!, a.name);
    else if (kind === 'delete') {
      r = await one.drop(id!);
      const entry = entriesIn(before).find((e) => e.id === id);
      if (r.ok && entry) removed.push({ entry, files: filesOf(before, entry) });
    } else {
      let base = known.get(id!);
      if (base === undefined || a.other % 4 === 0) {
        const loaded = await one.loadContracts(id!);
        if (!loaded.ok || loaded.value.kind === 'foreign') continue;
        const { value } = loaded;
        base =
          value.kind === 'ours'
            ? one.ours(id!)
            : value.kind === 'absent'
              ? { kind: 'absent' }
              : { kind: 'leftover', ownerId: value.ownerId };
        known.set(id!, base);
      }
      if (kind === 'contracts' && base.kind === 'ours') over = base.file;
      r =
        kind === 'contracts'
          ? await one.contracts(id!, `/${mark}`, base)
          : await one.startOver(id!);
      if (r.ok) known.set(id!, one.ours(id!));
    }
    const after = await w.snap();
    if (racing !== undefined && mid) {
      const { id: of, schemaId } = keysIn(before[racing]);
      // the file of another was put under the pen: Р-23, the run ends here
      if ((of ?? schemaId ?? target) !== target) return null;
    }
    if (stats && one.st.log.filter((c) => c.path.endsWith('project.json')).length > 3 && mid)
      stats.repeats += r.ok ? 1 : 0;
    if (stats) {
      count(r.ok ? stats.done : stats.refused, kind);
      const was = entriesIn(before);
      const mine = one.project.manifest.schemas;
      if (list.some((e) => !was.some((d) => d.id === e.id))) stats.lost += 1;
      if (
        list.some((e) =>
          was.some((d) => d.id !== e.id && d.file === e.file && !mine.includes(d as never)),
        )
      )
        stats.namesakes += 1;
    }
    const wrong = broken(
      before,
      after,
      { kind, target, ok: r.ok, mark, name: a.name, mid, ...(over === undefined ? {} : { over }) },
      one,
      known,
    );
    if (wrong !== null) return `action ${i}, window ${a.who}: ${wrong}`;
  }
  // the project opens at the end, and every entry with a file loads
  const tap = new Tap(w.inner);
  const opened = await openProject(tap, w.dir);
  return opened.ok ? null : `the project does not open: ${opened.error.code}`;
}

const filesOf = (snap: Snap, entry: RawEntry): Snap =>
  Object.fromEntries(
    [entry.file, contractsFileOf(entry.file)].filter((n) => n in snap).map((n) => [n, snap[n]!]),
  );

/** Another program changes entries and files so that no entry names the file of another schema. True when it did. */
async function outside(
  w: World,
  a: Action,
  removed: { entry: RawEntry; files: Snap }[],
  next: () => number,
): Promise<boolean> {
  const snap = await w.snap();
  const entries = entriesIn(snap);
  const whole = entries.filter((e) => keysIn(snap[e.file]).id === e.id);
  const e = whole[a.which % Math.max(whole.length, 1)];
  const put = (file: string, content: string | undefined) =>
    content === undefined ? Promise.resolve() : w.put(file, content);
  const drop = async (file: string) => ((await w.has(file)) ? w.remove(file) : undefined);
  const point = (id: string, file: string) =>
    w.edit((all) => all.map((x) => (x.id === id ? { ...x, file } : x)));
  switch (a.kind) {
    case 'move': {
      if (e === undefined) return false;
      const to = `schemas/moved${next()}.json`;
      await put(to, snap[e.file]);
      await put(contractsFileOf(to), snap[contractsFileOf(e.file)]);
      await drop(e.file);
      await drop(contractsFileOf(e.file));
      await point(e.id, to);
      return true;
    }
    case 'swap':
    case 'swap, contracts stay': {
      const o = whole[a.other % Math.max(whole.length, 1)];
      if (e === undefined || o === undefined || o === e) return false;
      const pairs = [[e.file, o.file]];
      if (a.kind === 'swap') pairs.push([contractsFileOf(e.file), contractsFileOf(o.file)]);
      for (const [one, two] of pairs as [string, string][]) {
        await drop(one);
        await drop(two);
        await put(one, snap[two]);
        await put(two, snap[one]);
      }
      await point(e.id, o.file);
      await point(o.id, e.file);
      return true;
    }
    case 'drop the entry':
    case 'drop the entry and the files':
      if (e === undefined) return false;
      removed.push({ entry: e, files: filesOf(snap, e) });
      await w.edit((all) => all.filter((x) => x.id !== e.id));
      if (a.kind === 'drop the entry and the files')
        for (const n of Object.keys(filesOf(snap, e))) await drop(n);
      return true;
    case 'return the entry':
    case 'return the entry and the files': {
      const back = removed[a.which % Math.max(removed.length, 1)];
      if (back === undefined) return false;
      const { entry, files } = back;
      const held = entries.some((x) => x.id === entry.id || x.file === entry.file);
      const inside = snap[entry.file];
      const foreign = inside !== undefined && keysIn(inside).id !== entry.id;
      if (held || foreign) return false;
      if (a.kind === 'return the entry and the files')
        for (const [n, content] of Object.entries(files)) if (!(n in snap)) await put(n, content);
      await w.edit((all) => [entry, ...all]);
      return true;
    }
    case 'reorder':
      await w.edit((all) => [
        ...all.slice(a.which % (all.length + 1)),
        ...all.slice(0, a.which % (all.length + 1)),
      ]);
      return true;
    case 'drop the file':
      if (e === undefined) return false;
      await drop(e.file);
      return true;
    default:
      return false;
  }
}

/** Cuts a failing run down: any action whose removal keeps it failing goes. */
async function shortest(actions: Action[], windows: number): Promise<string> {
  let left = actions;
  for (
    let size = Math.ceil(left.length / 2);
    size >= 1;
    size = size === 1 ? 0 : Math.ceil(size / 2)
  )
    for (let i = 0; i < left.length;) {
      const without = [...left.slice(0, i), ...left.slice(i + size)];
      if ((await run(without, windows)) !== null) left = without;
      else i += size;
    }
  const lines = left.map((a) => JSON.stringify(a));
  return `${await run(left, windows)}\n${lines.join('\n')}`;
}
const statsOf = (): Stats => ({
  done: new Map(),
  refused: new Map(),
  namesakes: 0,
  lost: 0,
  repeats: 0,
});
async function explore(
  kinds: readonly Kind[],
  windows: number,
  runs: number,
  length: number,
  seed = SEED,
  middle: readonly (typeof OUTSIDE)[number][] = [],
) {
  const rand = mulberry32(seed);
  const stats = statsOf();
  for (let i = 0; i < runs; i += 1) {
    const actions = Array.from({ length }, () => {
      const action = draw(rand, kinds, windows);
      if (middle.length === 0 || rand() < 0.5) return action;
      const when = rand() < 0.5 ? 'before' : 'after';
      const act = draw(rand, middle, windows);
      return { ...action, mid: { act, when } } as Action;
    });
    if ((await run(actions, windows, stats)) !== null)
      expect.fail(`run ${i} of seed ${seed}: ${await shortest(actions, windows)}`);
  }
  return stats;
}

describe('random runs', () => {
  it('S-26 two windows, 200 runs of 20 actions', async () => {
    const stats = await explore(WINDOW_ACTIONS, 2, 200, 20);
    for (const kind of WINDOW_ACTIONS)
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    expect(stats.namesakes).toBeGreaterThanOrEqual(50);
  }, 60_000);

  it('three windows and another program, 300 runs of 30 actions', async () => {
    const stats = await explore(
      [...MORE_WINDOW_ACTIONS, ...MORE_WINDOW_ACTIONS, ...OUTSIDE],
      3,
      300,
      30,
    );
    for (const kind of [...MORE_WINDOW_ACTIONS, ...OUTSIDE])
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    expect(stats.lost).toBeGreaterThanOrEqual(1000);
  }, 120_000);

  it('another program in the middle of the operations of two windows, 300 runs of 20 actions', async () => {
    const middle = OUTSIDE.filter((kind) => kind !== 'drop the file');
    const stats = await explore(MORE_WINDOW_ACTIONS, 2, 300, 20, SEED, middle);
    for (const kind of middle)
      expect(stats.done.get(`mid ${kind}`), kind).toBeGreaterThanOrEqual(30);
    expect(stats.repeats).toBeGreaterThanOrEqual(100);
  }, 120_000);
});

it('control: the check sees a file that was overwritten, a doubled entry and an edit that is not there', async () => {
  const w = await memoryWorld();
  const one = await w.open();
  const before = await w.snap();
  const did = { kind: 'save' as const, target: 'sch_z', ok: true, mark: 'm', name: 'z' };
  const check = async () => broken(before, await w.snap(), did, one, new Map());
  expect(await check()).toBe('the accepted edit is not under the entry');
  await w.put('schemas/x.json', text(schemaOf('sch_x', 'x', 'other')));
  expect(await check()).toMatch(/x\.json of sch_x is lost/);
  await w.put('schemas/x.contracts.json', text(contractsOf('sch_z')));
  await w.edit((all) => [...all, { id: 'sch_y', file: 'schemas/x.json', name: 'y' }]);
  expect(await check()).toMatch(/two entries of one file/);
});
