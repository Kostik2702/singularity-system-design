// @vitest-environment node
// Random actions that do not overlap, of windows and of another program. The files are checked after every action,
// without the application; a failing run is cut down.
import { describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/contracts';
import { contractsFileOf, openProject } from '@/storage/projects';
import { T0, T9, Tap, memoryWorld, contractsOf, markOf, ok, schemaOf, toJsonText } from './support';
import type { RawEntry, Window, World } from './support';

const SEED = 20261225;

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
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
/** what lies in the files is not what the entries say */
const INSIDE = [
  'swap the schema files',
  'swap the entries',
  'move, a newer format',
  'change the id inside',
  'raise the version',
  'damage the file',
  'forbid the reading',
  'put it right',
] as const;
/** the name, the date of creation and the unknown keys of project.json are written anew, the entries stay */
const ROOT = 'change the root';

type WindowKind = (typeof MORE_WINDOW_ACTIONS)[number];
type Kind = WindowKind | (typeof OUTSIDE)[number] | (typeof INSIDE)[number] | typeof ROOT;
/**
 * Everything random of an action is drawn before the run, so a run without some of its actions is still the same run.
 */
interface Action {
  kind: Kind;
  who: number;
  /** Which schema, by the place in the list of the actor. */
  which: number;
  other: number;
  name: string;
  /**
   * What another program does inside the operation: right before its first write, or at its second read of
   * project.json.
   */
  mid?: { act: Action; when: 'before' | 'after' };
}
const NAMES = ['x', 'x', 'x', 'y'];

function draw(random: () => number, kinds: readonly Kind[], windows: number): Action {
  const pick = (count: number) => Math.floor(random() * count);

  return {
    kind: kinds[pick(kinds.length)]!,
    who: pick(windows),
    which: pick(1000),
    other: pick(1000),
    name: NAMES[pick(NAMES.length)]!,
  };
}

type Snap = Record<string, string>;

function keysIn(content: string | undefined): {
  id?: string;
  schemaId?: string;
  formatVersion?: number;
} {
  try {
    return JSON.parse(content ?? '') as never;
  } catch {
    return {};
  }
}

function entriesIn(snap: Snap): RawEntry[] {
  return (JSON.parse(snap['project.json']!) as { schemas: RawEntry[] }).schemas;
}

function isSame(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isBackup(name: string): boolean {
  return name.endsWith('.bak.json');
}

function isContractsPath(name: string): boolean {
  return name.endsWith('.contracts.json');
}

interface Stats {
  done: Map<string, number>;
  refused: Map<string, number>;
  namesakes: number;
  lost: number;
  /** Operations that ended well after a repeat. */
  repeats: number;
  codes: Map<string, number>;
  /** Operations that ended well in a window whose root was not the one on the disk. */
  staleRoots: number;
}
/** The root the other program left last, kept by the test itself: without `updatedAt` and the entries. */
interface Theirs {
  root: Record<string, unknown>;
}
const LATE = '2030-01-01T00:00:00.000Z';
const UNKNOWN = ['team', 'gone', 'constructor', 'Name', '\u00e9'];
const VALUES = [null, 0, '', 'text', [1], { deep: 1 }, false];

/** A whole new root by the numbers of the action: a key that is not chosen is taken away. */
function newRoot({ which, other }: Action): Record<string, unknown> {
  return {
    formatVersion: 1,
    id: 'prj_1',
    name: ['Chat', '', 'Proj', 'Имя'][which % 4],
    createdAt: other % 2 === 0 ? T0 : '2025-05-05T00:00:00.000Z',
    ...Object.fromEntries(
      UNKNOWN.filter((_key, i) => (which >> (i + 2)) & 1).map((key, i) => [
        key,
        VALUES[(other + i) % VALUES.length],
      ]),
    ),
  };
}

/** The keys of a root and their values, whatever their order. */
function flat(manifest: Record<string, unknown>): string {
  return JSON.stringify(
    Object.entries(manifest)
      .filter(([key]) => key !== 'schemas')
      .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1)),
  );
}

function addCount(map: Map<string, number>, key: string) {
  return map.set(key, (map.get(key) ?? 0) + 1);
}

interface Did {
  kind: WindowKind;
  target: string | undefined;
  ok: boolean;
  mark: string;
  name: string;
  /** Another program was there in the middle: `before` is what it left. */
  isMidway?: boolean;
  // the contracts were written beside a schema file that is gone
  isLost?: boolean;
}

interface Change {
  before: Snap;
  after: Snap;
  did: Did;
}

interface SnapFile {
  name: string;
  content: string;
}

function doubledFile(after: Snap): string | null {
  const files = entriesIn(after).map((entry) => entry.file.toLowerCase());

  return new Set(files).size === files.length ? null : `two entries of one file: ${files.join()}`;
}

function foreignFile({ before, after }: Change, one: Window): string | null {
  const was = entriesIn(before);

  for (const entry of entriesIn(after)) {
    const inside = after[entry.file];
    // what another program left so is not the doing of this action
    const isLeft =
      was.find((listedEntry) => listedEntry.id === entry.id)?.file === entry.file &&
      keysIn(before[entry.file]).id === keysIn(inside).id;
    // a lost entry comes back when its file cannot be read or does not say whose it is
    const holder = keysIn(inside).id;
    const isBlind = one.storage.isBroken('readBytes', entry.file) || holder === undefined;

    const isAnother = inside !== undefined && holder !== entry.id;

    if (isAnother && !isLeft && !isBlind) {
      return `${entry.file} is not of ${entry.id}`;
    }
  }

  return null;
}

// a deletion takes only its own files when the entry was gone
function wrongRemoval({ name, content }: SnapFile, was: RawEntry[], target?: string) {
  const { id, schemaId } = keysIn(content);
  const isListed = was.some((entry) => entry.id === target);

  if (!isListed && (isContractsPath(name) ? schemaId : id) !== target) {
    return `the entry of ${target} was gone, but ${name} of ${id ?? schemaId} went`;
  }

  return null;
}

// a schema file that names another schema, or is of a newer format, is not touched by a write
function wrongWrite({ name, content }: SnapFile, { kind, target }: Did) {
  const { id, formatVersion } = keysIn(content);

  if (isContractsPath(name)) {
    return null;
  }

  if (id !== undefined && id !== target) {
    return `${name} of ${id} changed by "${kind}"`;
  }

  return formatVersion === 2 ? `${name} of a newer format changed by "${kind}"` : null;
}

function wrongTouch({ before, after, did }: Change): string | null {
  const was = entriesIn(before);

  for (const [name, content] of Object.entries(before)) {
    if (name === 'project.json' || isBackup(name) || after[name] === content) {
      continue;
    }

    const file = { name, content };
    const wrong =
      did.kind === 'delete' ? wrongRemoval(file, was, did.target) : wrongWrite(file, did);

    if (wrong !== null) {
      return wrong;
    }
  }

  return null;
}

// also when a file cannot be read and no free name could be looked for
function doubledInList(one: Window): string | null {
  const listed = one.project.manifest.schemas.map((entry) => entry.file.toLowerCase());

  return new Set(listed).size === listed.length
    ? null
    : `one file twice in the list: ${listed.join()}`;
}

function wrongRefusalInTheMiddle({ before, after, did }: Change): string | null {
  const { kind, target } = did;

  if (before['project.json'] !== after['project.json']) {
    return `refused ${kind}, but written`;
  }

  for (const [name, content] of Object.entries(before)) {
    const { id, schemaId } = keysIn(content);

    if ((id ?? schemaId) !== target && after[name] !== content) {
      return `refused ${kind}, but ${name} changed`;
    }
  }

  return null;
}

// the schemas the action does not concern: entry and both files as they were
function changedEntry({ before, after, did }: Change): string | null {
  const now = entriesIn(after);

  for (const entry of entriesIn(before)) {
    if (entry.id === did.target) {
      continue;
    }

    const listedNow = now.find((listedEntry) => listedEntry.id === entry.id);

    if (!isSame(listedNow, entry)) {
      return `the entry of ${entry.id} changed`;
    }
  }

  return null;
}

interface Owners {
  did: Did;
  now: RawEntry[];
  live: Set<string>;
  listedIds: Set<string>;
}

function isRightlyChanged(name: string, owner: string | undefined, owners: Owners): boolean {
  const { did, live, listedIds } = owners;

  // the remnant of a deleted schema
  if (owner !== undefined && !live.has(owner) && isContractsPath(name)) {
    return true;
  }

  // a deletion removes what is of no schema of project.json or of this window
  if (did.kind === 'delete' && !live.has(owner ?? '') && !listedIds.has(owner ?? '')) {
    return true;
  }

  return isOwnUnsigned(name, owner, owners);
}

// the own file that does not say whose it is is written over
function isOwnUnsigned(name: string, owner: string | undefined, { did, now }: Owners): boolean {
  return (
    owner === undefined &&
    !isContractsPath(name) &&
    now.find((entry) => entry.id === did.target)?.file === name
  );
}

function isCopied({ before, after }: Change, content: string): boolean {
  return Object.entries(after).some(
    ([key, otherContent]) => isBackup(key) && !(key in before) && otherContent === content,
  );
}

function lostFile(change: Change, one: Window): string | null {
  const { before, after, did } = change;
  const now = entriesIn(after);
  const live = new Set(now.map((entry) => entry.id));
  const listedIds = new Set(one.project.manifest.schemas.map((entry) => entry.id));
  const owners: Owners = { did, now, live, listedIds };

  for (const [name, content] of Object.entries(before)) {
    if (name === 'project.json' || after[name] === content) {
      continue;
    }

    const { id, schemaId } = keysIn(content);
    const owner = isContractsPath(name) ? schemaId : id;

    if (isBackup(name)) {
      return `a copy changed: ${name}`;
    }

    if (owner === did.target || isRightlyChanged(name, owner, owners)) {
      continue;
    }

    if (!isCopied(change, content)) {
      return `${name} of ${owner} is lost by "${did.kind}" of ${did.target}`;
    }
  }

  return null;
}

function foreignWrite({ before, after, did }: Change): string | null {
  for (const [name, content] of Object.entries(after)) {
    if (before[name] === content || name === 'project.json' || isBackup(name)) {
      continue;
    }

    const { id, schemaId } = keysIn(content);

    if ((isContractsPath(name) ? schemaId : id) !== did.target) {
      return `${name} written with another owner`;
    }
  }

  return null;
}

function hasContracts(after: Snap, file: string, { target, mark }: Did): boolean {
  const doc = after[contractsFileOf(file)] ?? '';

  return keysIn(doc).schemaId === target && doc.includes(mark);
}

function wrongLostContracts({ before, after, did }: Change, file: string): string | null {
  if (before['project.json'] !== after['project.json']) {
    return 'lost, but project.json changed';
  }

  if (after[file] !== undefined) {
    return `lost, but ${file} is there`;
  }

  return hasContracts(after, file, did) ? null : 'lost, and the contracts are not there';
}

function wrongSchema(after: Snap, mine: RawEntry, { kind, mark, name }: Did): string | null {
  const schema = after[mine.file];

  if (schema === undefined) {
    return `${kind} accepted, but there is no file`;
  }

  const parsed = JSON.parse(schema) as { name: string; nodes: { id: string; name: string }[] };

  if (kind === 'save' && markOf(parsed) !== mark) {
    return 'the accepted edit is not under the entry';
  }

  if (kind === 'rename' && (mine.name !== name || parsed.name !== name)) {
    return 'two names';
  }

  return null;
}

interface Accepting {
  did: Did;
  bases: Map<string, ContractsBase>;
}

function wrongAcceptedContracts(after: Snap, mine: RawEntry, { did, bases }: Accepting) {
  if (!hasContracts(after, mine.file, did)) {
    return 'accepted contracts are not there';
  }

  return bases.has(did.target!) ? null : 'no base';
}

function wrongTarget(
  change: Change,
  one: Window,
  bases: Map<string, ContractsBase>,
): string | null {
  const { after, did } = change;
  const { kind, target } = did;
  const mine = entriesIn(after).find((entry) => entry.id === target);

  if (kind === 'delete') {
    return mine === undefined ? null : 'deleted, but the entry is there';
  }

  if (kind === 'contracts' && did.isLost) {
    return wrongLostContracts(change, mine?.file ?? one.fileOf(target!)!);
  }

  if (mine === undefined) {
    return `${kind} accepted, but there is no entry`;
  }

  if (kind === 'contracts') {
    return wrongAcceptedContracts(after, mine, { did, bases });
  }

  return kind === 'start over' ? null : wrongSchema(after, mine, did);
}

// what no action may leave, whatever it answered
function wrongAnyway(change: Change, one: Window): string | null {
  return (
    doubledFile(change.after) ??
    foreignFile(change, one) ??
    wrongTouch(change) ??
    doubledInList(one)
  );
}

function wrongSuccess(change: Change, one: Window, bases: Map<string, ContractsBase>) {
  return (
    changedEntry(change) ??
    lostFile(change, one) ??
    foreignWrite(change) ??
    wrongTarget(change, one, bases)
  );
}

/** What is wrong with the project after an action of a window on the schema `target`; null when nothing is. */
function broken(change: Change, one: Window, bases: Map<string, ContractsBase>): string | null {
  const { before, after, did } = change;
  const wrong = wrongAnyway(change, one);

  if (wrong !== null) {
    return wrong;
  }

  if (did.ok) {
    return wrongSuccess(change, one, bases);
  }

  if (did.isMidway) {
    return wrongRefusalInTheMiddle(change);
  }

  return isSame(before, after) ? null : `refused ${did.kind}, but the files changed`;
}

interface Run {
  world: World;
  ones: readonly Window[];
  bases: Map<string, ContractsBase>[];
  removed: { entry: RawEntry; files: Snap }[];
  theirs: Theirs;
  /** The number of the last file or id another program made up. */
  fresh: number;
  stats: Stats | undefined;
}

/** One action of a window; `seen` is what the other program did in its middle. */
interface Call {
  action: Action;
  one: Window;
  known: Map<string, ContractsBase>;
  id: string | undefined;
  mark: string;
  seen: Seen;
}

interface Seen {
  before: Snap;
  isMet: boolean;
  /** The file the operation was about to write when the program came in: it cannot know what lies there by then. */
  racing?: string;
}

interface Result {
  ok: boolean;
  isLost?: boolean;
}

interface Done {
  target: string | undefined;
  result: Result;
}

interface Meeting {
  one: Window;
  mid: NonNullable<Action['mid']>;
  seen: Seen;
}

async function meet(run: Run, { one, mid, seen }: Meeting) {
  const { act, when } = mid;
  const at = one.storage.log[one.storage.log.length - 1]!.path.slice(run.world.dir.length + 1);

  if (at === 'project.json' && when === 'before') {
    return;
  }

  seen.isMet = await outside(run, act);

  if (when === 'before') {
    seen.racing = at;
  }

  if (seen.isMet) {
    seen.before = await run.world.snap();

    if (run.stats) {
      addCount(run.stats.done, `mid ${act.kind}`);
    }
  }
}

function armMiddle(run: Run, { action, one, seen }: Call): void {
  const { mid } = action;

  // one that did not run before belongs to an action that ended early
  one.storage.forget();

  if (mid === undefined || action.kind === 'delete') {
    return;
  }

  const enter = () => meet(run, { one, mid, seen });

  if (mid.when === 'before') {
    one.storage.before({ op: 'writeText', ends: '', nth: 1 }, enter);
  } else {
    one.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, enter);
  }
}

async function createOne({ one, action }: Call): Promise<Done> {
  const made = await one.create(action.name);
  const target = made.ok ? made.value.schema.id : undefined;

  return { target, result: made };
}

async function dropOne(run: Run, { one, id, seen }: Call): Promise<Done> {
  const result = await one.drop(id!);
  const entry = entriesIn(seen.before).find((listedEntry) => listedEntry.id === id);

  if (result.ok && entry) {
    run.removed.push({ entry, files: filesOf(seen.before, entry) });
  }

  return { target: id, result };
}

/** The base the window writes against; undefined when it has nothing to write against. */
async function baseFor({ action, one, known, id }: Call): Promise<ContractsBase | undefined> {
  const kept = known.get(id!);

  if (kept !== undefined && action.other % 4 !== 0) {
    return kept;
  }

  const loaded = await one.loadContracts(id!);

  if (!loaded.ok || loaded.value.kind === 'foreign') {
    return undefined;
  }

  const { value } = loaded;
  let base: ContractsBase;

  if (value.kind === 'ours') {
    base = one.ours(id!);
  } else if (value.kind === 'absent') {
    base = { kind: 'absent' };
  } else {
    base = { kind: 'leftover', ownerId: value.ownerId };
  }

  known.set(id!, base);

  return base;
}

async function writeContracts(call: Call): Promise<Done | undefined> {
  const { action, one, known, id, mark } = call;
  const base = await baseFor(call);

  if (base === undefined) {
    return undefined;
  }

  const result =
    action.kind === 'contracts'
      ? await one.contracts(id!, `/${mark}`, base)
      : await one.startOver(id!);

  if (result.ok) {
    known.set(id!, one.ours(id!));
  }

  return { target: id, result };
}

async function perform(run: Run, call: Call): Promise<Done | undefined> {
  const { action, one, id, mark } = call;

  switch (action.kind) {
    case 'create':
      return createOne(call);
    case 'save':
      return { target: id, result: await one.save(id!, mark) };
    case 'rename':
      return { target: id, result: await one.rename(id!, action.name) };
    case 'delete':
      return dropOne(run, call);
    default:
      return writeContracts(call);
  }
}

/** The run ends where the file of another was put under the pen. */
function isFileOfAnotherInTheWay({ racing, isMet, before }: Seen, target?: string): boolean {
  if (racing === undefined || !isMet) {
    return false;
  }

  const { id: of, schemaId } = keysIn(before[racing]);

  if ((of ?? schemaId ?? target) !== target) {
    return true;
  }

  // so is a file that does not say whose it is, once its entry is another's
  const holder = entriesIn(before).find((entry) => entry.file === racing)?.id ?? target;

  return of === undefined && schemaId === undefined && holder !== target;
}

function countResult(stats: Stats, kind: WindowKind, result: Result): void {
  addCount(result.ok ? stats.done : stats.refused, kind);

  if (!result.ok) {
    addCount(stats.codes, (result as unknown as { error: { code: string } }).error.code);
  }
}

/** `list` is the list of the window before the action. */
function countList(stats: Stats, list: readonly { id: string; file: string }[], call: Call): void {
  const was = entriesIn(call.seen.before);
  const mine = call.one.project.manifest.schemas;

  if (list.some((entry) => !was.some((listedEntry) => listedEntry.id === entry.id))) {
    stats.lost += 1;
  }

  const isNamesake = (entry: { id: string; file: string }) =>
    was.some(
      (listedEntry) =>
        listedEntry.id !== entry.id &&
        listedEntry.file === entry.file &&
        !mine.includes(listedEntry as never),
    );

  if (list.some(isNamesake)) {
    stats.namesakes += 1;
  }
}

function countRepeat(stats: Stats, { one, seen }: Call, result: Result): void {
  const reads = one.storage.log.filter((call) => call.path.endsWith('project.json')).length;

  if (reads > 3 && seen.isMet) {
    stats.repeats += result.ok ? 1 : 0;
  }
}

/** Accepted: the root of the other program, on the disk and in the window; refused: the window keeps its own. */
async function wrongRoot(run: Run, { one, action }: Call, { held, result }: Outcome) {
  const { kind } = action;
  const root = flat({ ...run.theirs.root, updatedAt: T9 });
  const mine = flat({ ...one.project.manifest });

  if (result.ok && result.isLost && kind === 'contracts') {
    // nothing went to project.json, so the window has nothing new from it
    return mine === held ? null : `lost ${kind}: the window has ${mine}`;
  }

  if (!result.ok) {
    return mine === held ? null : `refused ${kind}: the window has ${mine}`;
  }

  return wrongAcceptedRoot(run, kind, { root, mine, held });
}

interface Roots {
  /** The one that had to be taken. */
  root: string;
  mine: string;
  held: string;
}

async function wrongAcceptedRoot(run: Run, kind: Kind, { root, mine, held }: Roots) {
  const written = flat((await run.world.raw()) as Record<string, unknown>);

  if (written !== root) {
    return `${kind}: the root is ${written}, not ${root}`;
  }

  if (mine !== root) {
    return `${kind}: the window has ${mine}, not ${root}`;
  }

  if (run.stats && held !== root && held !== flat({ ...run.theirs.root, updatedAt: T0 })) {
    run.stats.staleRoots += 1;
  }

  return null;
}

interface Outcome {
  /** The root of the window before the action. */
  held: string;
  result: Result;
}

async function reopen(run: Run, one: Window, known: Map<string, ContractsBase>): Promise<void> {
  one.project = ok(await openProject(one.storage, run.world.dir));
  known.clear();

  if (run.stats) {
    addCount(run.stats.done, 'reopen');
  }
}

/** What an action of a window came to: what is wrong, null when the run ends there, undefined when it goes on. */
async function windowStep(run: Run, call: Call, i: number): Promise<string | null | undefined> {
  const { action, one, known, id, mark, seen } = call;
  const kind = action.kind as WindowKind;
  const list = one.project.manifest.schemas;
  const held = flat({ ...one.project.manifest });

  armMiddle(run, call);
  const done = await perform(run, call);

  if (done === undefined) {
    return undefined;
  }

  const { target = id, result } = done;
  const after = await run.world.snap();

  if (isFileOfAnotherInTheWay(seen, target)) {
    return null;
  }

  if (run.stats) {
    countRepeat(run.stats, call, result);
    countResult(run.stats, kind, result);
    countList(run.stats, list, call);
  }

  const did: Did = {
    kind,
    target,
    ok: result.ok,
    mark,
    name: action.name,
    isMidway: seen.isMet,
    isLost: result.ok && result.isLost === true,
  };
  const wrong = broken({ before: seen.before, after, did }, one, known);

  if (wrong !== null) {
    return `action ${i}, window ${action.who}: ${wrong}`;
  }

  const stray = await wrongRoot(run, call, { held, result });

  return stray === null ? undefined : `action ${i}, ${stray}`;
}

function isOfAnotherProgram(kind: Kind): boolean {
  return [...OUTSIDE, ...INSIDE, ROOT].includes(kind as never);
}

async function step(run: Run, action: Action, i: number): Promise<string | null | undefined> {
  const before = await run.world.snap();

  if (isOfAnotherProgram(action.kind)) {
    const isDone = await outside(run, action);

    if (isDone && run.stats) {
      addCount(run.stats.done, action.kind);
    }

    return undefined;
  }

  const one = run.ones[action.who]!;
  const known = run.bases[action.who]!;

  if (action.kind === 'reopen') {
    await reopen(run, one, known);

    return undefined;
  }

  const list = one.project.manifest.schemas;
  const id = list[action.which % Math.max(list.length, 1)]?.id;

  if (id === undefined && action.kind !== 'create') {
    return undefined;
  }

  const seen: Seen = { before, isMet: false };

  return windowStep(run, { action, one, known, id, mark: `m${i}`, seen }, i);
}

async function startRun(windows: number, stats: Stats | undefined): Promise<Run> {
  const world = await memoryWorld([
    { id: 'sch_x', name: 'x', file: 'schemas/x.json' },
    { id: 'sch_z', name: 'y', file: 'schemas/y.json' },
  ]);
  const ones = await Promise.all(Array.from({ length: windows }, () => world.open()));
  const bases = ones.map(() => new Map<string, ContractsBase>());
  const theirs: Theirs = { root: { formatVersion: 1, id: 'prj_1', name: 'Proj', createdAt: T0 } };

  return { world, ones, bases, removed: [], theirs, fresh: 0, stats };
}

/** One run over a fresh project; the first thing that is wrong, or null. */
async function run(
  actions: readonly Action[],
  windows: number,
  stats?: Stats,
): Promise<string | null> {
  const context = await startRun(windows, stats);

  for (const [i, action] of actions.entries()) {
    const verdict = await step(context, action, i);

    if (verdict !== undefined) {
      return verdict;
    }
  }

  // the project opens at the end, and every entry with a file loads
  const tap = new Tap(context.world.inner);
  const opened = await openProject(tap, context.world.dir);

  return opened.ok ? null : `the project does not open: ${opened.error.code}`;
}

function filesOf(snap: Snap, entry: RawEntry): Snap {
  return Object.fromEntries(
    [entry.file, contractsFileOf(entry.file)]
      .filter((name) => name in snap)
      .map((name) => [name, snap[name]!]),
  );
}

/** One change of another program, with what the disk held before it. */
interface Outer {
  run: Run;
  action: Action;
  snap: Snap;
  entries: RawEntry[];
  /** One of the entries whose file is its own. */
  listedEntry: RawEntry | undefined;
}

type OuterChange = (outer: Outer) => Promise<boolean>;

async function put({ run }: Outer, file: string, content: string | undefined): Promise<void> {
  if (content !== undefined) {
    await run.world.put(file, content);
  }
}

async function drop({ run }: Outer, file: string): Promise<void> {
  const isThere = await run.world.has(file);

  if (isThere) {
    await run.world.remove(file);
  }
}

async function point({ run }: Outer, id: string, file: string): Promise<void> {
  await run.world.edit((all) => all.map((entry) => (entry.id === id ? { ...entry, file } : entry)));
}

function nextNumber({ run }: Outer): number {
  run.fresh += 1;

  return run.fresh;
}

/** A change of the listed entry; false when there is none. */
function onEntry(change: (outer: Outer, entry: RawEntry) => Promise<void>): OuterChange {
  return async (outer) => {
    if (outer.listedEntry === undefined) {
      return false;
    }

    await change(outer, outer.listedEntry);

    return true;
  };
}

async function changeRoot({ run, action, entries }: Outer): Promise<boolean> {
  run.theirs.root = newRoot(action);
  await run.world.put(
    'project.json',
    toJsonText({ ...run.theirs.root, updatedAt: LATE, schemas: entries }),
  );

  return true;
}

async function move(outer: Outer, entry: RawEntry): Promise<void> {
  const to = `schemas/moved${nextNumber(outer)}.json`;

  await put(outer, to, outer.snap[entry.file]);
  await put(outer, contractsFileOf(to), outer.snap[contractsFileOf(entry.file)]);
  await drop(outer, entry.file);
  await drop(outer, contractsFileOf(entry.file));
  await point(outer, entry.id, to);
}

async function exchange(outer: Outer, one: string, two: string): Promise<void> {
  await drop(outer, one);
  await drop(outer, two);
  await put(outer, one, outer.snap[two]);
  await put(outer, two, outer.snap[one]);
}

function swapWhole({ hasKeptContracts }: { hasKeptContracts: boolean }): OuterChange {
  return async (outer) => {
    const { action, snap, entries, listedEntry } = outer;
    const whole = entries.filter((entry) => keysIn(snap[entry.file]).id === entry.id);
    const entry = whole[action.other % Math.max(whole.length, 1)];

    if (listedEntry === undefined || entry === undefined || entry === listedEntry) {
      return false;
    }

    await exchange(outer, listedEntry.file, entry.file);

    if (!hasKeptContracts) {
      await exchange(outer, contractsFileOf(listedEntry.file), contractsFileOf(entry.file));
    }

    await point(outer, listedEntry.id, entry.file);
    await point(outer, entry.id, listedEntry.file);

    return true;
  };
}

function dropEntry({ hasDroppedFiles }: { hasDroppedFiles: boolean }): OuterChange {
  return onEntry(async (outer, listedEntry) => {
    const { run, snap } = outer;
    const files = filesOf(snap, listedEntry);

    run.removed.push({ entry: listedEntry, files });
    await run.world.edit((all) => all.filter((entry) => entry.id !== listedEntry.id));

    if (hasDroppedFiles) {
      for (const key of Object.keys(files)) {
        await drop(outer, key);
      }
    }
  });
}

async function putBack(outer: Outer, files: Snap): Promise<void> {
  for (const [key, content] of Object.entries(files)) {
    if (!(key in outer.snap)) {
      await put(outer, key, content);
    }
  }
}

function returnEntry({ hasReturnedFiles }: { hasReturnedFiles: boolean }): OuterChange {
  return async (outer) => {
    const { run, action, snap, entries } = outer;
    const back = run.removed[action.which % Math.max(run.removed.length, 1)];

    if (back === undefined) {
      return false;
    }

    const { entry, files } = back;
    const isHeld = entries.some((listed) => listed.id === entry.id || listed.file === entry.file);
    const inside = snap[entry.file];
    const isForeign = inside !== undefined && keysIn(inside).id !== entry.id;

    if (isHeld || isForeign) {
      return false;
    }

    if (hasReturnedFiles) {
      await putBack(outer, files);
    }

    await run.world.edit((all) => [entry, ...all]);

    return true;
  };
}

async function reorder({ run, action }: Outer): Promise<boolean> {
  await run.world.edit((all) => [
    ...all.slice(action.which % (all.length + 1)),
    ...all.slice(0, action.which % (all.length + 1)),
  ]);

  return true;
}

// of any two entries, so that a second swap may put the first right
function swapAny({ isOfEntries }: { isOfEntries: boolean }): OuterChange {
  return async (outer) => {
    const { action, entries } = outer;
    const one = entries[action.which % Math.max(entries.length, 1)];
    const two = entries[action.other % Math.max(entries.length, 1)];

    if (one === undefined || two === undefined || one === two) {
      return false;
    }

    if (isOfEntries) {
      await point(outer, one.id, two.file);
      await point(outer, two.id, one.file);

      return true;
    }

    await exchange(outer, one.file, two.file);

    return true;
  };
}

/** The file of the entry is written again with what `patch` makes of it. */
async function rewrite(outer: Outer, entry: RawEntry, patch: object): Promise<void> {
  await put(outer, entry.file, toJsonText({ ...JSON.parse(outer.snap[entry.file]!), ...patch }));
}

async function moveNewer(outer: Outer, entry: RawEntry): Promise<void> {
  const to = `schemas/next${nextNumber(outer)}.json`;

  await put(outer, to, toJsonText({ ...JSON.parse(outer.snap[entry.file]!), formatVersion: 2 }));
  await point(outer, entry.id, to);
}

async function forbidReading({ run }: Outer, entry: RawEntry): Promise<void> {
  for (const one of run.ones) {
    for (const op of ['readBytes', 'readText'] as const) {
      one.storage.break(op, entry.file);
    }
  }
}

// every entry gets a file that is its own, and every file can be read
async function putRight(outer: Outer): Promise<boolean> {
  const { run, snap, entries } = outer;

  for (const one of run.ones) {
    one.storage.mend();
  }

  for (const entry of entries) {
    const { id, formatVersion } = keysIn(snap[entry.file]);

    if (id !== entry.id || formatVersion === 2) {
      await put(outer, entry.file, toJsonText(schemaOf(entry.id, entry.name)));
      await drop(outer, contractsFileOf(entry.file));
    }
  }

  return entries.length > 0;
}

const CHANGES: Record<Exclude<Kind, WindowKind>, OuterChange> = {
  [ROOT]: changeRoot,
  move: onEntry(move),
  swap: swapWhole({ hasKeptContracts: false }),
  'swap, contracts stay': swapWhole({ hasKeptContracts: true }),
  'drop the entry': dropEntry({ hasDroppedFiles: false }),
  'drop the entry and the files': dropEntry({ hasDroppedFiles: true }),
  'return the entry': returnEntry({ hasReturnedFiles: false }),
  'return the entry and the files': returnEntry({ hasReturnedFiles: true }),
  reorder,
  'drop the file': onEntry((outer, entry) => drop(outer, entry.file)),
  'swap the schema files': swapAny({ isOfEntries: false }),
  'swap the entries': swapAny({ isOfEntries: true }),
  'move, a newer format': onEntry(moveNewer),
  'change the id inside': onEntry((outer, entry) =>
    rewrite(outer, entry, { id: `sch_alien${nextNumber(outer)}` }),
  ),
  'raise the version': onEntry((outer, entry) => rewrite(outer, entry, { formatVersion: 2 })),
  'damage the file': onEntry((outer, entry) => put(outer, entry.file, '<<<<<<< HEAD')),
  'forbid the reading': onEntry(forbidReading),
  'put it right': putRight,
};

/** Another program changes entries and files so that no entry names the file of another schema. True when it did. */
async function outside(run: Run, action: Action): Promise<boolean> {
  const snap = await run.world.snap();
  const entries = entriesIn(snap);
  const whole = entries.filter((entry) => keysIn(snap[entry.file]).id === entry.id);
  const listedEntry = whole[action.which % Math.max(whole.length, 1)];
  const change = CHANGES[action.kind as Exclude<Kind, WindowKind>];

  return change({ run, action, snap, entries, listedEntry });
}

/** Drops every chunk of `size` actions without which the run still fails. */
async function cut(actions: Action[], size: number, windows: number): Promise<Action[]> {
  let left = actions;

  for (let i = 0; i < left.length;) {
    const without = [...left.slice(0, i), ...left.slice(i + size)];
    const wrong = await run(without, windows);

    if (wrong === null) {
      i += size;
    } else {
      left = without;
    }
  }

  return left;
}

/** Cuts a failing run down: any action whose removal keeps it failing goes. */
async function shortest(actions: Action[], windows: number): Promise<string> {
  let left = actions;

  for (
    let size = Math.ceil(left.length / 2);
    size >= 1;
    size = size === 1 ? 0 : Math.ceil(size / 2)
  ) {
    left = await cut(left, size, windows);
  }

  const lines = left.map((action) => JSON.stringify(action));

  return `${await run(left, windows)}\n${lines.join('\n')}`;
}

function statsOf(): Stats {
  return {
    done: new Map(),
    refused: new Map(),
    namesakes: 0,
    lost: 0,
    repeats: 0,
    codes: new Map(),
    staleRoots: 0,
  };
}

interface Exploration {
  windows: number;
  runs: number;
  length: number;
  seed?: number;
  middle?: readonly Kind[];
}

async function explore(
  kinds: readonly Kind[],
  { windows, runs, length, seed = SEED, middle = [] }: Exploration,
) {
  const random = mulberry32(seed);
  const stats = statsOf();

  for (let i = 0; i < runs; i += 1) {
    const actions = Array.from({ length }, () => {
      const action = draw(random, kinds, windows);

      if (middle.length === 0 || random() < 0.5) {
        return action;
      }

      const when = random() < 0.5 ? 'before' : 'after';
      const act = draw(random, middle, windows);

      return { ...action, mid: { act, when } } as Action;
    });

    const wrong = await run(actions, windows, stats);

    if (wrong !== null) {
      expect.fail(`run ${i} of seed ${seed}: ${await shortest(actions, windows)}`);
    }
  }

  return stats;
}

describe('random runs', () => {
  it('S-26 two windows, 200 runs of 20 actions', async () => {
    const stats = await explore(WINDOW_ACTIONS, { windows: 2, runs: 200, length: 20 });

    for (const kind of WINDOW_ACTIONS) {
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    }

    expect(stats.namesakes).toBeGreaterThanOrEqual(50);
  }, 60_000);

  it('three windows and another program, 300 runs of 30 actions', async () => {
    const stats = await explore([...MORE_WINDOW_ACTIONS, ...MORE_WINDOW_ACTIONS, ...OUTSIDE], {
      windows: 3,
      runs: 300,
      length: 30,
    });

    for (const kind of [...MORE_WINDOW_ACTIONS, ...OUTSIDE]) {
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    }

    expect(stats.lost).toBeGreaterThanOrEqual(1000);
  }, 120_000);

  it('another program in the middle of the operations of two windows, 300 runs of 20 actions', async () => {
    const middle = OUTSIDE.filter((kind) => kind !== 'drop the file');
    const stats = await explore(MORE_WINDOW_ACTIONS, {
      windows: 2,
      runs: 300,
      length: 20,
      seed: SEED,
      middle,
    });

    for (const kind of middle) {
      expect(stats.done.get(`mid ${kind}`), kind).toBeGreaterThanOrEqual(30);
    }

    expect(stats.repeats).toBeGreaterThanOrEqual(100);
  }, 120_000);

  it('SSD-829 another program changes what is inside the files, three windows, 300 runs of 30 actions', async () => {
    const outer = [...INSIDE, 'drop the entry', 'return the entry'] as const;
    const stats = await explore([...MORE_WINDOW_ACTIONS, ...MORE_WINDOW_ACTIONS, ...outer], {
      windows: 3,
      runs: 300,
      length: 30,
    });

    for (const kind of [...MORE_WINDOW_ACTIONS, ...outer]) {
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    }

    for (const code of ['schema_mismatch', 'newer_version', 'io']) {
      expect(stats.codes.get(code), code).toBeGreaterThanOrEqual(100);
    }
  }, 120_000);

  it('SSD-829 the same in the middle of the operations of two windows, 300 runs of 20 actions', async () => {
    const middle = ['swap the entries', 'move, a newer format'] as const;
    const stats = await explore([...MORE_WINDOW_ACTIONS, ...MORE_WINDOW_ACTIONS, 'put it right'], {
      windows: 2,
      runs: 300,
      length: 20,
      seed: SEED,
      middle,
    });

    for (const kind of middle) {
      expect(stats.done.get(`mid ${kind}`), kind).toBeGreaterThanOrEqual(100);
    }

    for (const code of ['schema_mismatch', 'newer_version']) {
      expect(stats.codes.get(code), code).toBeGreaterThanOrEqual(100);
    }
  }, 120_000);

  it('SSD-860 another program changes the root of project.json too, three windows, 300 runs of 30 actions', async () => {
    const stats = await explore(
      [...MORE_WINDOW_ACTIONS, ...MORE_WINDOW_ACTIONS, ...OUTSIDE, ...INSIDE, ROOT, ROOT, ROOT],
      { windows: 3, runs: 300, length: 30 },
    );

    for (const kind of [...MORE_WINDOW_ACTIONS, ROOT]) {
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    }

    expect(stats.staleRoots).toBeGreaterThanOrEqual(500);
  }, 120_000);

  it('SSD-860 the same in the middle of the operations of two windows, 300 runs of 20 actions', async () => {
    const middle = [ROOT, 'move', 'drop the entry'] as const;
    const stats = await explore([...MORE_WINDOW_ACTIONS, ROOT], {
      windows: 2,
      runs: 300,
      length: 20,
      seed: SEED,
      middle,
    });

    for (const kind of middle) {
      expect(stats.done.get(`mid ${kind}`), kind).toBeGreaterThanOrEqual(100);
    }

    expect(stats.repeats).toBeGreaterThanOrEqual(100);
    expect(stats.staleRoots).toBeGreaterThanOrEqual(500);
  }, 120_000);
});

it('control: the check sees a file that was overwritten, a doubled entry and an edit that is not there', async () => {
  const world = await memoryWorld();
  const one = await world.open();
  const before = await world.snap();
  const did = { kind: 'save' as const, target: 'sch_z', ok: true, mark: 'm', name: 'z' };
  const check = async () => broken({ before, after: await world.snap(), did }, one, new Map());

  expect(await check()).toBe('the accepted edit is not under the entry');
  await world.put('schemas/x.json', toJsonText(schemaOf('sch_x', 'x', 'other')));
  expect(await check()).toMatch(/x\.json of sch_x changed by "save"/);
  await world.put('schemas/x.contracts.json', toJsonText(contractsOf('sch_z')));
  await world.edit((all) => [...all, { id: 'sch_y', file: 'schemas/x.json', name: 'y' }]);
  expect(await check()).toMatch(/two entries of one file/);
});
