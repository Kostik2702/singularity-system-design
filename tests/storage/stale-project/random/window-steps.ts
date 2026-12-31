// One action of a window in a random run, with what another program does in its middle.
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { contractsFileOf, loadContracts, openProject } from '@/storage/projects';
import type { FileTexts } from '@/storage/testing/file-texts';
import { FIRST_DAY, HOLIDAY } from '@/storage/testing/clock';
import { ok } from '@tests/storage/stale-project/support';
import type { Window } from '@tests/storage/stale-project/support';
import {
  type WindowKind,
  type Kind,
  type Action,
  type Stats,
  flat,
  addCount,
  type Did,
  type Run,
} from './actions';
import { keysIn, entriesIn, broken, filesOf } from './checks';
import { outside } from './other-program';

/** One action of a window; `seen` is what the other program did in its middle. */
interface Call {
  action: Action;
  one: Window;
  known: Map<string, ContractsBase>;
  id: string | undefined;
  mark: string;
  seen: Seen;
}

export interface Seen {
  before: FileTexts;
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

  // One that did not run before belongs to an action that ended early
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

  const loaded = await enterAgain(one, id!);

  if (loaded === undefined) {
    return undefined;
  }

  known.set(id!, loaded);

  return loaded;
}

/** The window enters the view anew: what it reads now is what it knows of the file. */
async function enterAgain(one: Window, id: string): Promise<ContractsBase | undefined> {
  const loaded = await loadContracts({ adapter: one.storage, project: one.project }, id, {
    shouldAskMark: true,
  });

  if (!loaded.ok || loaded.value.kind === 'foreign') {
    return undefined;
  }

  const { value } = loaded;

  if (value.kind !== 'ours') {
    return value;
  }

  const file = contractsFileOf(one.fileOf(id)!);

  return { kind: 'ours', file, mark: value.mark ?? null, doc: value.doc };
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

  // As a session: what the answer says it learnt is kept, after a refusal too
  if (result.base !== undefined) {
    known.set(id!, result.base);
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

  // So is a file that does not say whose it is, once its entry is another's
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
  const root = flat({ ...run.theirs.root, updatedAt: HOLIDAY });
  const mine = flat({ ...one.project.manifest });

  if (result.ok && result.isLost && kind === 'contracts') {
    // Nothing went to project.json, so the window has nothing new from it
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

  if (run.stats && held !== root && held !== flat({ ...run.theirs.root, updatedAt: FIRST_DAY })) {
    run.stats.staleRoots += 1;
  }

  return null;
}

interface Outcome {
  /** The root of the window before the action. */
  held: string;
  result: Result;
}

export async function reopen(
  run: Run,
  one: Window,
  known: Map<string, ContractsBase>,
): Promise<void> {
  one.project = ok(await openProject(one.storage, run.world.dir));
  known.clear();

  if (run.stats) {
    addCount(run.stats.done, 'reopen');
  }
}

/** What an action of a window came to: what is wrong, null when the run ends there, undefined when it goes on. */
export async function windowStep(
  run: Run,
  call: Call,
  i: number,
): Promise<string | null | undefined> {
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
