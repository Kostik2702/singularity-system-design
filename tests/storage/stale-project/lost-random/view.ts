// What one operation saw and did, read from its events: an expectation comes from them alone.
import { isContractsPath } from '@/storage/testing/paths';
import type { Event } from '@tests/storage/stale-project/meddler';
import type { RawEntry, World } from '@tests/storage/stale-project/support';
import type { Kind } from './acts';

export function keysIn(content: string | null): { id?: string; schemaId?: string } {
  try {
    return (JSON.parse(content ?? '') ?? {}) as never;
  } catch {
    return {};
  }
}

export function entriesIn(content: string | null): RawEntry[] {
  return (JSON.parse(content!) as { schemas: RawEntry[] }).schemas;
}

export interface Said {
  ok: boolean;
  isLost?: true;
  restored?: string[];
  isWritten?: boolean;
  isRepeated?: true;
  error?: { code: string; isSchemaLost?: true; isSchemaWritten?: true; hasSchemaMoved?: true };
}

export type Counts = Record<string, number>;

/** The file was put between a write and its ask for the mark, and written over: nothing has read it since. */
export const NOT_READ = 'limit: put under the own mark, not read';

/** The same, read since, but only to learn whose it is: the sheet beside it was gone. */
export const READ_FOR_OWNER = 'limit: put under the own mark, read for its owner';

/** The same, and an operation before had read its content: it goes to a copy. */
export const READ_BEFORE = 'read under the own mark before';

export function isBackup(path: string) {
  return path.endsWith('.bak.json');
}

export function last<Item>(all: readonly Item[]): Item | undefined {
  return all[all.length - 1];
}

/** Contracts as a value: the order of keys and the spaces are no difference; another text stays as it is. */
export function contentOf(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), (_, value: unknown) => sortKeys(value));
  } catch {
    return text;
  }
}

function sortKeys(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
  );
}

export interface Judged {
  world: World;
  kind: Kind;
  otherSaid: Said;
  events: readonly Event[];
  own: ReadonlySet<string>;
  files: ReadonlyMap<string, string>;
  /** The contents the window knows in this operation: confirmed, attempted, and what it sends. */
  known: ReadonlySet<string>;
  /** The events of the whole run, this operation included. */
  history: readonly Event[];
  created: string | undefined;
  counts: Counts;
}

/** One operation and what its events come to. */
export interface View extends Judged {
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

export function viewOf(judged: Judged): View {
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

export function note({ counts }: View, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/** The reads of the window at `path`, strictly inside the span. */
export function reads({ mine }: View, path: string, { from, to }: Span): Event[] {
  const isInside = (event: Event) => event.at > from && event.at < to;

  return mine.filter(
    (event) => event.op.startsWith('read') && event.path === path && isInside(event),
  );
}

export function isTouchedAfter({ theirs }: View, path: string, at: number): boolean {
  return theirs.some((event) => event.path === path && event.at > at);
}

export function isLooked(view: View, path: string, span: Span): boolean {
  return reads(view, path, span).some((read) => !read.hasFailed);
}

export function spanOfTry({ tries, start }: View, nth: number, at: number): Span {
  return { from: nth === 0 ? start - 1 : tries[nth - 1]!.at, to: at };
}
