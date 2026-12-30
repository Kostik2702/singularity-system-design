// @vitest-environment node
// Random runs: one window works while another program changes the entry and the two files of X before any call, and any
// call may fail. Events alone judge it (`Meddler`); a failing run is cut down.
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

/** What another program does to X: `C` is the contracts file under the entry or of the window, `S` the schema file. */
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

/** Where the schema X lies when the other program comes, and what project.json lists. */
interface Place {
  world: World;
  all: RawEntry[];
  schema: string;
  contracts: string;
}

async function erase({ world }: Place, file: string): Promise<void> {
  const isThere = await world.has(file);

  if (isThere) {
    await world.remove(file);
  }
}

function dropEntry({ world }: Place) {
  return world.edit((list) => list.filter((listedEntry) => listedEntry.id !== SCHEMA_X.id));
}

async function returnEntry({ world, all, schema }: Place): Promise<void> {
  // no entry names the file of another: a second window would not do that either
  if (all.some((listedEntry) => listedEntry.id === SCHEMA_X.id || listedEntry.file === schema)) {
    return;
  }

  await world.edit((list) => [...list, { id: SCHEMA_X.id, file: schema, name: SCHEMA_X.name }]);
}

async function dropEntryAndContracts(place: Place): Promise<void> {
  await dropEntry(place);
  await erase(place, place.contracts);
}

async function dropAll(place: Place): Promise<void> {
  await dropEntry(place);
  await erase(place, place.schema);
  await erase(place, place.contracts);
}

function putContracts({ world, contracts }: Place, content: string) {
  return world.put(contracts, content);
}

/** The entry is dropped and the contracts file gets `content`. */
function dropEntryWith(content: string) {
  return async (place: Place) => {
    await dropEntry(place);
    await putContracts(place, content);
  };
}

function putSchema({ world, schema }: Place, content: string) {
  return world.put(schema, content);
}

const OF_SCHEMA_Z = toJsonText(contractsOf(SCHEMA_Z.id, '/z put there'));

const ACTS: Record<Outside, (place: Place) => Promise<unknown>> = {
  'drop the entry': dropEntry,
  'drop the entry and C': dropEntryAndContracts,
  'return the entry': returnEntry,
  'drop everything of X': dropAll,
  'erase C': (place) => erase(place, place.contracts),
  'C of Z': (place) => putContracts(place, OF_SCHEMA_Z),
  'drop the entry, C of Z': dropEntryWith(OF_SCHEMA_Z),
  'drop the entry, C of a gone schema': dropEntryWith(GONE),
  'drop the entry, C is junk': dropEntryWith('<<<<<<< HEAD'),
  'C without schemaId': (place) => putContracts(place, '{"formatVersion": 1, "edges": {}}'),
  'drop the entry, C is newer': dropEntryWith(NEWER),
  'C as it was': (place) => putContracts(place, toJsonText(contractsOf(SCHEMA_X.id))),
  'erase S': (place) => erase(place, place.schema),
  'S as it was': (place) => putSchema(place, toJsonText(schemaOf(SCHEMA_X.id, SCHEMA_X.name))),
  'S of a third schema': (place) => putSchema(place, toJsonText(schemaOf('sch_third', 'third'))),
  'S is junk': (place) => putSchema(place, '<<<<<<< HEAD'),
  'S is newer': (place) =>
    putSchema(place, toJsonText({ ...schemaOf(SCHEMA_X.id, SCHEMA_X.name), formatVersion: 99 })),
};

async function outside(world: World, act: Outside, one: Window): Promise<void> {
  const all = await world.entries();
  const schema =
    all.find((listedEntry) => listedEntry.id === SCHEMA_X.id)?.file ?? one.fileOf(SCHEMA_X.id)!;

  await ACTS[act]({ world, all, schema, contracts: contractsFileOf(schema) });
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

interface Judged {
  world: World;
  kind: Kind;
  otherSaid: Said;
  events: readonly Event[];
  own: ReadonlySet<string>;
  files: ReadonlyMap<string, string>;
  /** A refusal before this operation left the base in doubt. */
  isDoubted: boolean;
  created: string | undefined;
  counts: Counts;
}

/** One operation and what its events come to. */
interface View extends Judged {
  manifest: string;
  mine: Event[];
  theirs: Event[];
  start: number;
  wrote: Event[];
  isOfContracts: boolean;
  contracts: Event[];
  tries: Event[];
  stamps: Event[];
}

interface Span {
  from: number;
  to: number;
}

function viewOf(judged: Judged): View {
  const { world, kind, events } = judged;
  const manifest = world.path('project.json');
  const mine = events.filter((event) => event.who === 'window');
  const theirs = events.filter((event) => event.who === 'outside');
  const wrote = mine.filter((event) => event.op.startsWith('write') && !event.hasFailed);
  const start = events[0]?.at ?? 0;
  const isOfContracts = kind === 'contracts' || kind === 'start over';
  const contracts = wrote.filter((event) => isContractsPath(event.path) && !isBackup(event.path));
  const tries = mine.filter((event) => event.op === 'writeText' && isContractsPath(event.path));
  const stamps = wrote.filter((event) => event.path === manifest);
  const file = { manifest, mine, theirs, start, wrote, contracts, tries, stamps };

  return { ...judged, ...file, isOfContracts };
}

function note({ counts }: View, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/** The reads of the window at `path`, strictly inside the span. */
function reads({ mine }: View, path: string, { from, to }: Span): Event[] {
  const isInside = (event: Event) => event.at > from && event.at < to;

  return mine.filter(
    (event) => event.op.startsWith('read') && event.path === path && isInside(event),
  );
}

function isTouchedAfter({ theirs }: View, path: string, at: number): boolean {
  return theirs.some((event) => event.path === path && event.at > at);
}

// the number of writes and of calls is bounded: one repeat
function wrongCount({ tries, stamps, mine, isOfContracts }: View): string | null {
  if (tries.length > (isOfContracts ? 2 : 0)) {
    return `${tries.length} writes of contracts`;
  }

  if (stamps.length > 1) {
    return `${stamps.length} writes of project.json`;
  }

  return mine.length > 40 ? `${mine.length} calls` : null;
}

function isLooked(view: View, path: string, span: Span): boolean {
  return reads(view, path, span).some((read) => !read.hasFailed);
}

function spanOfTry({ tries, start }: View, nth: number, at: number): Span {
  return { from: nth === 0 ? start - 1 : tries[nth - 1]!.at, to: at };
}

function wrongOfAnother({ kind }: View, path: string, owner: string | undefined): string | null {
  if (kind === 'delete D') {
    return owner === SCHEMA_D.id ? null : `${kind} removed ${path} of ${owner}`;
  }

  return owner === SCHEMA_Z.id ? null : `${kind} changed ${path} of ${owner}`;
}

/** A change of a file that this window did not write: the other schema's stays, the rest is in a copy. */
function wrongOverwrite(view: View, event: Event, owner: string | undefined): string | null {
  const { kind, tries, files } = view;

  if (['save Z', 'rename Z', 'delete D'].includes(kind)) {
    return wrongOfAnother(view, event.path, owner);
  }

  // "Start over" is the answer of the user to "this is the file of another schema": its first pass copies and replaces
  const isAnswered = kind === 'start over' && event.at === tries[0]?.at;

  if (owner === SCHEMA_Z.id && !isAnswered) {
    return `${event.path} of the live Z was changed`;
  }

  // the schema file that does not say whose it is is written over under its entry
  if (!isContractsPath(event.path) && owner === undefined) {
    return null;
  }

  const isCopied = [...files].some(([file, text]) => isBackup(file) && text === event.before);

  if (!isCopied) {
    return `${event.path} of ${owner} is lost`;
  }

  note(view, 'copied');

  return null;
}

/** The look a write of contracts gave the file first, and what is wrong when it had to and did not. */
function lookBefore(view: View, event: Event): { hasLooked: boolean; wrong: string | null } {
  const { tries, isDoubted } = view;
  const nth = tries.findIndex((attempt) => attempt.at === event.at);
  const isLookDue = nth > 0 || isDoubted;
  const hasLooked = isLooked(view, event.path, spanOfTry(view, nth, event.at));
  const wrong =
    isLookDue && !hasLooked ? `write ${nth + 1} of ${event.path} without a look at it` : null;

  return { hasLooked, wrong };
}

/** It was put there after the last look: nothing sees it. */
function isRaced(view: View, event: Event): boolean {
  const { start, theirs } = view;
  const before = reads(view, event.path, { from: start - 1, to: event.at });
  const seen = last(before.filter((read) => !read.hasFailed));
  const changed =
    last(theirs.filter((read) => read.path === event.path && read.at < event.at))?.at ?? 0;

  return seen !== undefined && changed > seen.at;
}

function wrongChange(view: View, event: Event): string | null {
  if (isBackup(event.path)) {
    return `the copy ${event.path} was changed`;
  }

  const { id, schemaId } = keysIn(event.before);
  const owner = isContractsPath(event.path) ? schemaId : id;

  if (isContractsPath(event.path) && event.op === 'writeText') {
    const { hasLooked, wrong } = lookBefore(view, event);

    // the first write of a window that knows its file does not look: a named limit
    if (wrong !== null || !hasLooked) {
      return wrong;
    }
  }

  if (isRaced(view, event) || owner === SCHEMA_X.id || view.own.has(event.before!)) {
    return null;
  }

  return wrongOverwrite(view, event, owner);
}

function isChangeOfFile({ manifest }: View, event: Event): boolean {
  if (!['writeText', 'writeBytes', 'remove'].includes(event.op) || event.hasFailed) {
    return false;
  }

  return event.path !== manifest && event.before !== null && event.before !== event.after;
}

// the file of the live Z is never written, moved or removed, wherever it lies; what this window did not write stays,
// or is in a copy, once the window had to look at it
function wrongChanges(view: View): string | null {
  for (const event of view.mine) {
    const wrong = isChangeOfFile(view, event) ? wrongChange(view, event) : null;

    if (wrong !== null) {
      return wrong;
    }
  }

  return null;
}

function blindWrite(view: View): string | null {
  const { tries, isDoubted } = view;

  for (const event of tries) {
    const nth = tries.indexOf(event);

    if (nth === 0 && !isDoubted) {
      continue;
    }

    if (!isLooked(view, event.path, spanOfTry(view, nth, event.at))) {
      return `write ${nth + 1} of ${event.path} without a look at it`;
    }
  }

  return null;
}

// the save put x.json where its own last look found nothing, or listed nothing: the contracts follow
function isSheetPut(view: View): boolean {
  const { kind, wrote, mine, manifest } = view;

  if (kind !== 'save') {
    return false;
  }

  const sheet = last(wrote.filter((event) => keysIn(event.after).id === SCHEMA_X.id));
  const isPass = (event: Event) => event.path === manifest && event.op === 'readText';
  const pass = last(mine.filter((event) => isPass(event) && event.at < (sheet?.at ?? 0)));

  if (sheet === undefined) {
    return false;
  }

  const found = last(reads(view, sheet.path, { from: pass!.at, to: sheet.at }));

  return (found?.before ?? null) === null;
}

/** The last stamp of project.json and the last read of it that did not fail. */
interface Looks {
  stamp: Event | undefined;
  lastRead: Event | undefined;
  isFilled: boolean;
}

function looksOf(view: View): Looks {
  const { stamps, mine, manifest } = view;
  const isRead = (event: Event) => event.op === 'readText' && event.path === manifest;
  const lastRead = last(mine.filter((event) => isRead(event) && !event.hasFailed));

  return { stamp: stamps[0], lastRead, isFilled: isSheetPut(view) };
}

// the one success without project.json: no x.json (with an entry or not), and the contracts of X were at the path
function wrongLostWrite(view: View, lastRead: Event | undefined): string | null {
  const { otherSaid, contracts, start, files } = view;

  if (lastRead === undefined) {
    return 'lost without a look at project.json';
  }

  if ('restored' in otherSaid) {
    return 'lost, and something came back';
  }

  const lastWrite = last(contracts);

  if (lastWrite === undefined) {
    return 'lost, and nothing was written';
  }

  const schema = lastWrite.path.replace('.contracts.json', '.json');

  if (last(reads(view, schema, { from: start - 1, to: lastWrite.at }))?.before !== null) {
    return 'lost, but the schema file was seen';
  }

  // another file may lie there by the next look: that one is copied, as everywhere
  const looks = reads(view, lastWrite.path, { from: lastRead.at, to: lastWrite.at });
  const seen = looks.filter((event) => !event.hasFailed);

  if (!seen.some((event) => keysIn(event.before).schemaId === SCHEMA_X.id)) {
    return 'lost, and the contracts of X were not seen at the path';
  }

  if (
    !isTouchedAfter(view, lastWrite.path, lastWrite.at) &&
    files.get(lastWrite.path) !== lastWrite.after
  ) {
    return 'lost, and the contracts are not there';
  }

  note(view, 'written beside a schema that is gone');

  return null;
}

/** An accepted write of X or of its contracts. */
interface Accepted {
  entry: RawEntry;
  /** The ids project.json listed when the write last read it. */
  had: Set<string>;
  stamp: Event;
  lastRead: Event;
}

/** The contracts file under the entry of an accepted write, and the look the write gave it. */
interface Under {
  path: string;
  lastWrite: Event;
  check: Event | undefined;
  isListedBefore: boolean;
}

function wrongUnder(view: View, { path, lastWrite, check, isListedBefore }: Under): string | null {
  const there = view.files.get(path) ?? null;

  if (!isTouchedAfter(view, lastWrite.path, lastWrite.at)) {
    return path !== lastWrite.path || there !== lastWrite.after
      ? 'accepted, the contracts are not there'
      : null;
  }

  if (isListedBefore) {
    note(view, 'limit: the entry was whole');
  } else if (check === undefined) {
    return 'the entry came back without a look at the contracts';
  } else if (check.hasFailed) {
    note(view, 'the check could not be read');
  } else if (isTouchedAfter(view, path, check.at)) {
    note(view, 'limit: after the check');
  } else if (there !== lastWrite.after) {
    return `the entry is back, the contracts are not`;
  }

  return null;
}

function wrongContractsThere(view: View, { entry, had, stamp, lastRead }: Accepted): string | null {
  const path = view.world.path(contractsFileOf(entry.file));
  const lastWrite = last(view.contracts)!;
  const check = last(reads(view, path, { from: lastRead.at, to: stamp.at }));
  const isListedBefore = had.has(SCHEMA_X.id);
  const wrong = wrongUnder(view, { path, lastWrite, check, isListedBefore });

  if (wrong !== null) {
    return wrong;
  }

  if (view.tries.length === 2) {
    note(view, 'saved by the repeat');
  }

  if (!isListedBefore && check === undefined) {
    return 'no check of the contracts';
  }

  return isListedBefore && check !== undefined ? 'a check though the entry was there' : null;
}

function wrongRestored(view: View, back: string[]): string | null {
  const { otherSaid } = view;

  if (JSON.stringify(otherSaid.restored ?? []) !== JSON.stringify(back)) {
    return `restored says ${otherSaid.restored?.join()}, the disk ${back.join()}`;
  }

  return 'restored' in otherSaid && back.length === 0 ? 'an empty restored' : null;
}

// `restored` is what the write brought back, against the file it had read
function broughtBack(view: View, stamp: Event, { had, isFilled }: Brought): string[] {
  const now = entriesIn(stamp.after).map((listedEntry) => listedEntry.id);
  const back = now.filter((id) => !had.has(id) && id !== view.created);

  if (isFilled && !back.includes(SCHEMA_X.id)) {
    back.push(SCHEMA_X.id);
    note(view, 'x.json was put under a whole entry');
  }

  return back;
}

interface Brought {
  had: Set<string>;
  isFilled: boolean;
}

function wrongAccepted(view: View, { stamp, lastRead, isFilled }: Looks): string | null {
  if (stamp === undefined || lastRead === undefined) {
    return 'accepted without project.json';
  }

  const had = new Set(entriesIn(lastRead.after).map((listedEntry) => listedEntry.id));
  const back = broughtBack(view, stamp, { had, isFilled });

  const wrong = wrongRestored(view, back);

  if (wrong !== null) {
    return wrong;
  }

  if (back.includes(SCHEMA_X.id)) {
    note(view, 'X came back');
  }

  if (view.kind !== 'save' && !view.isOfContracts) {
    return null;
  }

  const entry = entriesIn(stamp.after).find((listedEntry) => listedEntry.id === SCHEMA_X.id);

  if (entry === undefined) {
    return 'accepted, but there is no entry of X';
  }

  return view.isOfContracts ? wrongContractsThere(view, { entry, had, stamp, lastRead }) : null;
}

/** The last write of contracts, and whether its bytes are on the disk. */
function lastContracts({ contracts, files }: View) {
  const lastWrite = last(contracts);
  const path = lastWrite?.path ?? '';
  const isThere = lastWrite !== undefined && files.get(path) === lastWrite.after;

  return { lastWrite, path, isThere };
}

function wrongWritten(view: View): string | null {
  const { otherSaid } = view;
  const { lastWrite, path, isThere } = lastContracts(view);

  if (otherSaid.isWritten === undefined) {
    return 'a refusal without `written`';
  }

  if (!otherSaid.isWritten) {
    const isDenied = isThere && otherSaid.isRepeated !== true;

    return isDenied ? 'the first pass wrote, and said it did not' : null;
  }

  if (!isThere && !isTouchedAfter(view, path, lastWrite?.at ?? 0)) {
    return 'said to be written, not on the disk';
  }

  return lastWrite === undefined ? 'said to be written, never was' : null;
}

// after a repeat the answer is what lies on the disk
function wrongAfterRepeat(view: View): string | null {
  const { otherSaid, events, files, world, kind } = view;
  const { is } = writtenBy({
    events,
    files,
    dir: world.dir,
    schemaId: SCHEMA_X.id,
    isUnreadable: kind === 'contracts',
  });

  if (is === undefined) {
    note(view, 'changed after the last look');
  } else if (otherSaid.isWritten === is) {
    note(view, `repeat refused: written ${is}`);
  } else {
    return `written is ${otherSaid.isWritten}, the disk says ${is}`;
  }

  return null;
}

function wrongRefusedContracts(view: View): string | null {
  const { otherSaid, tries, mine, manifest } = view;
  const wrong = wrongWritten(view) ?? (otherSaid.isRepeated ? wrongAfterRepeat(view) : null);

  if (wrong !== null) {
    return wrong;
  }

  if (otherSaid.isRepeated) {
    note(view, `repeat refused: ${otherSaid.error!.code}`);
  }

  const isSaidRepeated = otherSaid.isRepeated === true;
  const hasRepeated = tries.length === 2 || isRepeated(mine, manifest);

  return isSaidRepeated === hasRepeated ? null : `repeated is ${otherSaid.isRepeated}`;
}

// a repeat answers for itself: one that stopped before it wrote says that the file has moved instead
function wrongPutSheet(view: View): string | null {
  const { otherSaid, wrote } = view;
  const writes = wrote.filter((event) => keysIn(event.after).id === SCHEMA_X.id);
  const isStopped = otherSaid.error!.hasSchemaMoved === true && writes.length < 2;

  if (isStopped) {
    note(view, 'the repeat stopped before x.json');
  } else if (otherSaid.error!.isSchemaLost !== true) {
    return 'x.json was put where there was none, and the refusal does not say so';
  }

  note(view, 'x.json was put, and refused');

  return null;
}

function wrongRefused(view: View, { stamp, isFilled }: Looks): string | null {
  const { otherSaid } = view;

  if ('restored' in otherSaid || 'isLost' in otherSaid) {
    return 'signs of a success in a refusal';
  }

  if (stamp !== undefined) {
    return 'refused, but project.json was written';
  }

  const wrong = isFilled ? wrongPutSheet(view) : null;

  if (wrong !== null) {
    return wrong;
  }

  return view.isOfContracts ? wrongRefusedContracts(view) : null;
}

function wrongAnswer(view: View, looks: Looks): string | null {
  const { otherSaid, kind } = view;

  if (!otherSaid.ok) {
    return wrongRefused(view, looks);
  }

  const isLostWrite = kind === 'contracts' && otherSaid.isLost === true;

  return isLostWrite && looks.stamp === undefined
    ? wrongLostWrite(view, looks.lastRead)
    : wrongAccepted(view, looks);
}

/** Whether the answer is one that `isLost` is judged in: nobody meddled and no call failed. */
function isQuietWrite({ kind, isOfContracts, theirs, mine }: View): boolean {
  const isWrite = kind === 'save' || isOfContracts;

  return isWrite && theirs.length === 0 && mine.every((event) => !event.hasFailed);
}

/** The schema was lost, by the first reads of the operation. */
function isLostByReads({ mine, manifest, isOfContracts }: View): boolean {
  const first = mine.find((event) => event.path === manifest)!;
  const isGone = !entriesIn(first.before).some((listedEntry) => listedEntry.id === SCHEMA_X.id);
  const file = mine.find((event) => event.op === 'readBytes' && !isContractsPath(event.path));
  const owner = keysIn(file?.before ?? null).id;
  const isMissing = isOfContracts && file !== undefined && file.before === null;

  return (isGone && owner !== SCHEMA_X.id) || isMissing;
}

// `isLost`: the entry was not there and x.json was not of X, by what the operation itself read last of both; for the
// contracts also when there is no x.json at all
function wrongLost(view: View): string | null {
  const { otherSaid } = view;
  const isLost = isLostByReads(view);
  const isSaidLost = otherSaid.ok
    ? otherSaid.isLost === true
    : otherSaid.error!.isSchemaLost === true;
  const isSilent = !otherSaid.ok && ['io', 'newer_version'].includes(otherSaid.error!.code);

  if (isSaidLost !== isLost && !(isLost && isSilent)) {
    return `lost is ${isSaidLost}, the disk says ${isLost}`;
  }

  if (isLost) {
    note(view, otherSaid.ok ? 'lost, saved' : 'lost, refused');
  }

  return null;
}

/** What is wrong with one operation, or null. */
function judge(judged: Judged): string | null {
  const view = viewOf(judged);
  const early = wrongCount(view) ?? wrongChanges(view) ?? blindWrite(view);

  if (early !== null) {
    return early;
  }

  const looks = looksOf(view);
  const copies = view.wrote.filter((event) => isBackup(event.path)).map((event) => event.after);

  if (new Set(copies).size !== copies.length) {
    return 'two copies of the same bytes';
  }

  const wrong = wrongAnswer(view, looks);

  if (wrong !== null) {
    return wrong;
  }

  return isQuietWrite(view) ? wrongLost(view) : null;
}

/** The operation read project.json for its place a second time: more than the place and the stamp of one pass. */
function isRepeated(mine: readonly Event[], manifest: string): boolean {
  return mine.filter((event) => event.op === 'readText' && event.path === manifest).length > 2;
}

/** One window over one project, with what the session of the window remembers. */
interface Session {
  world: World;
  meddler: Meddler;
  one: Window;
  own: Set<string>;
  base: ContractsBase;
  isDoubted: boolean;
  counts: Counts;
}

async function startSession(counts: Counts): Promise<Session> {
  const inner = new MemoryStorage();

  await inner.mkdir('/work');
  const world = await makeWorld(inner, '/work', [SCHEMA_X, SCHEMA_Z, SCHEMA_D]);
  const { project } = await world.open();
  const meddler = new Meddler(inner, world.dir);
  const one = new Window(new Tap(meddler), project);
  const base = one.ours(SCHEMA_X.id);

  return { world, meddler, one, own: new Set(), base, isDoubted: false, counts };
}

/** The other program before the operation and, armed, inside it. */
async function meddle({ world, meddler, one }: Session, step: Step): Promise<number> {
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

  return from;
}

interface Answer {
  otherSaid: Said;
  created?: string;
}

async function create({ one }: Session, i: number): Promise<Answer> {
  const made = await one.create(i % 2 === 0 ? 'x' : 'new');
  const created = made.ok ? made.value.schema.id : undefined;

  return { otherSaid: made as never, created };
}

async function write({ one, base }: Session, kind: Kind, i: number): Promise<unknown> {
  switch (kind) {
    case 'contracts':
      return one.contracts(SCHEMA_X.id, `/m${i}`, base);
    case 'start over':
      return one.startOver(SCHEMA_X.id);
    case 'save':
      return one.save(SCHEMA_X.id, `m${i}`);
    case 'save Z':
      return one.save(SCHEMA_Z.id, `m${i}`);
    case 'rename Z':
      return one.rename(SCHEMA_Z.id, `z${i}`);
    default:
      return one.drop(SCHEMA_D.id);
  }
}

async function operate(session: Session, kind: Kind, i: number): Promise<Answer> {
  if (kind === 'create') {
    return create(session, i);
  }

  return { otherSaid: (await write(session, kind, i)) as Said };
}

// `ours` after a write, `unsure` after a mismatch, a path given away or a refused repeat, even one that says "written"
function followContracts(session: Session, otherSaid: Said): void {
  const { one, counts } = session;

  if (otherSaid.ok || (otherSaid.isWritten && !otherSaid.isRepeated)) {
    session.base = one.ours(SCHEMA_X.id);
    session.isDoubted = false;

    return;
  }

  const isMismatch = ['schema_mismatch', 'contracts_path_conflict'].includes(otherSaid.error!.code);

  if (isMismatch || otherSaid.isRepeated) {
    session.base = { kind: 'unsure' };
    session.isDoubted = true;
    counts['in doubt'] = (counts['in doubt'] ?? 0) + 1;
  }
}

/** One operation of the run; what is wrong with it, or null. */
async function take(session: Session, step: Step, i: number): Promise<string | null> {
  const { world, meddler, own, counts } = session;
  const from = await meddle(session, step);
  const { otherSaid, created } = await operate(session, step.kind, i);
  const events = meddler.events.slice(from);

  for (const event of events) {
    if (event.who === 'window' && event.op === 'writeText') {
      own.add(event.after!);
    }
  }

  // "Start over" is not told what the window knows; its own first pass always reads
  const wrong = judge({
    world,
    kind: step.kind,
    otherSaid,
    events,
    own,
    files: await meddler.files(),
    isDoubted: step.kind === 'contracts' && session.isDoubted,
    created,
    counts,
  });

  if (wrong !== null) {
    return `step ${i} (${step.kind}, ${JSON.stringify(otherSaid)}): ${wrong}`;
  }

  counts[step.kind] = (counts[step.kind] ?? 0) + 1;

  if (step.kind === 'contracts') {
    followContracts(session, otherSaid);
  }

  return null;
}

async function run(steps: readonly Step[], counts: Counts): Promise<string | null> {
  const session = await startSession(counts);

  for (const [i, step] of steps.entries()) {
    const wrong = await take(session, step, i);

    if (wrong !== null) {
      return wrong;
    }
  }

  return null;
}

/** The runs one step shorter than `best`, or with one thing less done to a step. */
function shorterThan(best: Step[]): Step[][] {
  return best.flatMap((step, i) => {
    const tries = [
      best.filter((_, index) => index !== i),
      ...step.mid.map((_, index) =>
        best.with(i, { ...step, mid: step.mid.filter((_, position) => position !== index) }),
      ),
    ];

    if (step.failures.length) {
      tries.push(best.with(i, { ...step, failures: [] }));
    }

    if (step.between) {
      tries.push(best.with(i, { ...step, between: undefined }));
    }

    return tries;
  });
}

async function firstFailing(tries: Step[][]): Promise<{ steps: Step[]; why: string } | null> {
  for (const steps of tries) {
    const why = await run(steps, {});

    if (why !== null) {
      return { steps, why };
    }
  }

  return null;
}

/** The same failure with as few steps and as little done to them as can be. */
async function shorten(steps: Step[]): Promise<{ steps: Step[]; why: string }> {
  let best = { steps, why: (await run(steps, {}))! };

  for (let isChanged = true; isChanged;) {
    const next = await firstFailing(shorterThan(best.steps));

    isChanged = next !== null;
    best = next ?? best;
  }

  return best;
}

const RUNS = Number(process.env.ACC_RUNS ?? 4000);

it(`${RUNS} random runs keep every rule`, async () => {
  const random = mulberry32(Number(process.env.ACC_SEED ?? 20261225));
  const counts: Counts = {};

  for (let index = 0; index < RUNS; index += 1) {
    const steps = Array.from({ length: 7 }, () => draw(random));

    const wrong = await run(steps, counts);

    if (wrong !== null) {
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
