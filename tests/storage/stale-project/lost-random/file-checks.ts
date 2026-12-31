// The rules a run keeps for the files: what another wrote is not overwritten, changed or lost.
import { isContractsPath } from '@/storage/testing/paths';
import type { Event } from '@tests/storage/stale-project/meddler';
import { SCHEMA_D, SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import {
  NOT_READ,
  READ_BEFORE,
  READ_FOR_OWNER,
  keysIn,
  entriesIn,
  isBackup,
  last,
  contentOf,
  type View,
  note,
  reads,
  isTouchedAfter,
  isLooked,
  spanOfTry,
} from './view';

// The number of writes and of calls is bounded: one repeat
export function wrongCount({ tries, stamps, mine, isOfContracts }: View): string | null {
  if (tries.length > (isOfContracts ? 2 : 0)) {
    return `${tries.length} writes of contracts`;
  }

  if (stamps.length > 1) {
    return `${stamps.length} writes of project.json`;
  }

  return mine.length > 40 ? `${mine.length} calls` : null;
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

  // The schema file that does not say whose it is is written over under its entry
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

/** The last call of the window that told it what lies at the path, before the write. */
function lastLook({ mine }: View, { path, at }: Event): Event | undefined {
  const isLook = (event: Event) =>
    !event.hasFailed && (event.op === 'fileMark' || event.op === 'readBytes');

  return last(mine.filter((event) => event.path === path && event.at < at && isLook(event)));
}

/** It was put there after the last look: nothing sees it. */
function isRaced(view: View, event: Event): boolean {
  const seen = lastLook(view, event);
  const changed =
    last(view.theirs.filter((read) => read.path === event.path && read.at < event.at))?.at ?? 0;

  return seen !== undefined && changed > seen.at;
}

/** The ask for the mark after a write that took the file put between the two for the written one. */
function ownMarkOver({ history }: View, { path, at, before }: Event): Event | undefined {
  const calls = history.filter((event) => event.path === path && event.at < at);

  return calls.findLast((mark, position) => {
    const wrote = calls.slice(0, position).findLast((event) => event.who === 'window');
    const isAfterWrite =
      mark.op === 'fileMark' && wrote?.op === 'writeText' && mark.before !== wrote.after;
    const isUntouchedSince = !calls.slice(position).some((event) => event.who === 'outside');

    return isAfterWrite && mark.before === before && isUntouchedSince;
  });
}

/** A read of the file at the path that did not fail, after the ask for the mark and before the write. */
function readsUnder({ history }: View, mark: Event, event: Event): Event[] {
  const between = history.filter((call) => call.at > mark.at && call.at < event.at);

  return between.filter(
    (call) => call.op === 'readBytes' && call.path === event.path && !call.hasFailed,
  );
}

/** The write itself looks at the content right after it asked for the mark; other reads only ask whose the file is. */
function isOfContent({ history }: View, read: Event): boolean {
  const prior = history.findLast((call) => call.who === 'window' && call.at < read.at);

  return prior?.op === 'fileMark' && prior.path === read.path;
}

/**
 * The named limit of that mark: it holds until a write reads the content. From then on the window has seen what lies
 * there, and a mark that is the same is no excuse, in this operation or in a later one.
 */
function isUnderOwnMark(view: View, event: Event): boolean {
  const mark = ownMarkOver(view, event);

  if (mark === undefined) {
    return false;
  }

  const under = readsUnder(view, mark, event);
  const read = under.find((call) => isOfContent(view, call));

  if (read === undefined) {
    note(view, under.length === 0 ? NOT_READ : READ_FOR_OWNER);

    return true;
  }

  note(view, read.at < view.start ? READ_BEFORE : 'read under the own mark now');

  return false;
}

/** A write of contracts over another content: the window knows it, could not see it, or has copied it. */
function wrongContractsChange(view: View, event: Event, owner: string | undefined): string | null {
  const isKnown = view.known.has(contentOf(event.before ?? ''));

  if (isKnown || isRaced(view, event) || isUnderOwnMark(view, event)) {
    return null;
  }

  return wrongOverwrite(view, event, owner);
}

function wrongChange(view: View, event: Event): string | null {
  if (isBackup(event.path)) {
    return `the copy ${event.path} was changed`;
  }

  const { id, schemaId } = keysIn(event.before);
  const owner = isContractsPath(event.path) ? schemaId : id;

  if (isContractsPath(event.path) && event.op === 'writeText') {
    return wrongContractsChange(view, event, owner);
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

// The file of the live Z is never written, moved or removed, wherever it lies; what this window did not write stays,
// or is in a copy, once the window had to look at it
export function wrongChanges(view: View): string | null {
  for (const event of view.mine) {
    const wrong = isChangeOfFile(view, event) ? wrongChange(view, event) : null;

    if (wrong !== null) {
      return wrong;
    }
  }

  return null;
}

// Right before a write the window asks the mark or reads; a repeat reads again
export function blindWrite(view: View): string | null {
  const { tries, mine } = view;

  for (const [nth, event] of tries.entries()) {
    const before = last(mine.filter((call) => call.path === event.path && call.at < event.at));

    if (before?.op !== 'fileMark' && before?.op !== 'readBytes') {
      return `write ${nth + 1} of ${event.path} without the mark right before it`;
    }

    if (nth > 0 && !isLooked(view, event.path, spanOfTry(view, nth, event.at))) {
      return `write ${nth + 1} of ${event.path} without a look at it`;
    }
  }

  return null;
}

/** "Start over" copies what lies there; a save of the window never copies what it knows. */
export function wrongCopy({ kind, wrote, known }: View): string | null {
  const copies = wrote.filter((event) => isBackup(event.path));
  const isOwn = copies.some((event) => known.has(contentOf(event.after ?? '')));

  return kind === 'contracts' && isOwn ? 'a copy of what the window knows' : null;
}

// The save put x.json where its own last look found nothing, or listed nothing: the contracts follow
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
export interface Looks {
  stamp: Event | undefined;
  lastRead: Event | undefined;
  isFilled: boolean;
}

export function looksOf(view: View): Looks {
  const { stamps, mine, manifest } = view;
  const isRead = (event: Event) => event.op === 'readText' && event.path === manifest;
  const lastRead = last(mine.filter((event) => isRead(event) && !event.hasFailed));

  return { stamp: stamps[0], lastRead, isFilled: isSheetPut(view) };
}

// The one success without project.json: no x.json (with an entry or not), and the contracts of X were at the path
export function wrongLostWrite(view: View, lastRead: Event | undefined): string | null {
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

  // Another file may lie there by the next look: that one is copied, as everywhere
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

/** Whether the answer is one that `isLost` is judged in: nobody meddled and no call failed. */
export function isQuietWrite({ kind, isOfContracts, theirs, mine }: View): boolean {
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
export function wrongLost(view: View): string | null {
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
