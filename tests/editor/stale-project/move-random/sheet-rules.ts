// The rules about the sheet of X after a write that was refused over what lay in its place.
import { contractsFileOf } from '@/storage/projects';
import type { Event } from '@tests/storage/stale-project/meddler';
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import {
  EDITED_OVER,
  LAGGING,
  OUTLIVES,
  REFUSED_CONTRACTS,
  REFUSED_FOREIGN,
  REFUSED_NEWER,
  RETURNED_STAYS,
  note,
} from './counts';
import { flat, json, sheetOf } from './documents';
import type { Beside, Doc, Pass, Run, Seen, Sheet, SheetFile, Turn } from './shapes';
import { hasX, windowFile } from './watch';

const NEWER = 99;

/** A sheet of X that the window can read, of any version of its content. */
export function isSheetOwn(content: string | null | undefined): boolean {
  const sheet = json<SheetFile>(content);

  return sheet?.id === SCHEMA_X.id && sheet.formatVersion !== NEWER;
}

/** A sheet of X written by a later program. */
export function isSheetNewer(content: string | null | undefined): boolean {
  return json<Sheet>(content)?.id === SCHEMA_X.id && !isSheetOwn(content);
}

export function sheetIn(content: string | null) {
  const sheet = json<Sheet>(content);

  return sheet === null ? null : sheetOf(sheet);
}

/** A write that a rename makes: the name goes into the sheet that lies there. A save may run in the same step. */
export function isNameOnly({ renames }: Run, event: Event) {
  const isRename = renames.has(event) && event.op === 'writeText';

  if (!isRename || !isSheetOwn(event.before) || !isSheetOwn(event.after)) {
    return false;
  }

  return sheetIn(event.before) === sheetIn(event.after);
}

function passOf({ passes }: Run, { at }: Event): Pass | undefined {
  return passes.find((pass) => pass.at < at && at <= pass.until);
}

function isRead({ hasFailed, op, who }: Event) {
  return who === 'window' && !hasFailed && op.startsWith('read');
}

/** Without X in project.json a save goes round the file of another schema; a list that cannot be read hides nothing. */
function isListed({ manifest, meddler }: Run, { at }: Event) {
  const list = meddler.events.findLast((other) => {
    const isAsked = other.who === 'window' && other.path === manifest && other.op === 'readText';

    return isAsked && other.at < at;
  });

  return list === undefined || list.hasFailed || hasX(list.after);
}

/** A save read the place of the sheet and found there what is not of X or is newer. */
function isRefusal(run: Run, event: Event) {
  const isTheirs = isRead(event) && json(event.after) !== null && !isSheetOwn(event.after);

  // The reads of a rename are left out: it is refused with a notice, not with the status
  if (!isTheirs || run.renames.has(event)) {
    return false;
  }

  const isInTheWay = isSheetNewer(event.after) || isListed(run, event);

  return isInTheWay && passOf(run, event) !== undefined;
}

/** The sheet of X was written or found. */
function isSettling(event: Event) {
  const isWritten = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

  return (isWritten || isRead(event)) && isSheetOwn(event.after);
}

/** The last word of the window about the sheet at `path` before the clock `until` is a refusal. */
function isRefusedAt(run: Run, path: string, until: number) {
  const word = run.meddler.events.findLast((event) => {
    const isKnown = event.path === path && event.at > run.openedAt && event.at <= until;

    return isKnown && (isSettling(event) || isRefusal(run, event));
  });

  return word !== undefined && !isSettling(word);
}

/** The sheet of X stays refused to the end of what has been done. */
export function isSheetRefused(run: Run, path: string) {
  return isRefusedAt(run, path, Infinity);
}

/** "saved" is not said while the last write of the sheet was refused, whatever lies there now. */
export async function judgeRefused(run: Run, file: string): Promise<string | null> {
  const path = run.room.path(file);

  if (!isRefusedAt(run, path, Infinity)) {
    return null;
  }

  const files = await run.meddler.files();

  return isSheetOwn(files.get(path))
    ? 'saved, the write of the sheet was refused, and no write has found the returned one'
    : 'saved, the write of the sheet was refused, and the sheet of X is not there';
}

function isContractsRefusal(run: Run, event: Event) {
  const doc = json<Doc & { formatVersion: number }>(event.after);
  const isTheirs = doc?.schemaId === SCHEMA_Z.id || doc?.formatVersion === NEWER;

  return isTheirs && isRead(event) && passOf(run, event) !== undefined;
}

/** Which refusals the step has met: the rules above say nothing when there are none. */
export function noteRefusals(run: Run, { from }: Turn) {
  const path = run.room.path(windowFile(run));
  const kinds = run.meddler.events
    .slice(from)
    .filter((event) => event.path === path && isRefusal(run, event))
    .map(({ after }) => (isSheetNewer(after) ? REFUSED_NEWER : REFUSED_FOREIGN));

  for (const kind of new Set(kinds)) {
    note(run, kind);
  }

  const contractsPath = run.room.path(contractsFileOf(windowFile(run)));
  const isRefused = run.meddler.events
    .slice(from)
    .some((event) => event.path === contractsPath && isContractsRefusal(run, event));

  if (isRefused) {
    note(run, REFUSED_CONTRACTS);
  }
}

/** The last word of the window about the contracts at `path` before the clock `until` is a refusal. */
function isContractsRefusedAt(run: Run, path: string, until: number) {
  const word = run.meddler.events.findLast((event) => {
    const isWritten = event.op === 'writeText' && event.who === 'window' && !event.hasFailed;
    const isKnown = event.path === path && event.at > run.openedAt && event.at <= until;

    return isKnown && (isWritten || isRead(event));
  });

  return word !== undefined && isContractsRefusal(run, word);
}

/** How often a refusal met one of another kind: only then can the first be forgotten. */
export function noteOutlived(run: Run, { from }: Turn) {
  const { events } = run.meddler;
  const path = run.room.path(windowFile(run));
  const contractsPath = run.room.path(contractsFileOf(windowFile(run)));
  const until = events[from - 1]?.at ?? 0;
  const inStep = events.slice(from);
  const hasFailed = inStep.some((event) => event.hasFailed);

  if (hasFailed && isRefusedAt(run, path, until)) {
    note(run, `${OUTLIVES}: sheet`);
  }

  const isSheetRefused = inStep.some((event) => event.path === path && isRefusal(run, event));

  if ((hasFailed || isSheetRefused) && isContractsRefusedAt(run, contractsPath, until)) {
    note(run, `${OUTLIVES}: contracts`);
  }
}

/** The last sheet this window wrote since X was opened, a rename aside. */
function lastWritten(run: Run, before: number): Event | undefined {
  return run.meddler.events.findLast((event) => {
    const isWritten = isSettling(event) && event.op === 'writeText' && !isNameOnly(run, event);

    return isWritten && event.at > run.openedAt && event.at < before;
  });
}

/** Why a sheet put back after a refusal may be written over; null: it may not. */
function reasonToWriteOver(run: Run, event: Event): string | null {
  const now = sheetIn(event.after);
  const pass = passOf(run, event);

  if (pass === undefined || pass.isDirty || pass.sheet !== now) {
    return EDITED_OVER;
  }

  const written = lastWritten(run, event.at);

  if (written === undefined) {
    return null;
  }

  if (sheetIn(written.after) !== now) {
    return LAGGING;
  }

  // Its record failed, so the sheet was owed before the refusal, and is written as ever
  const stamp = run.meddler.events.find((other) => {
    return other.who === 'window' && other.path === run.manifest && other.at > written.at;
  });

  return stamp?.hasFailed ? 'let: the record of the written sheet had failed' : null;
}

function isWriteOver({ hasFailed, before, after, op }: Event) {
  const isChange = op === 'writeText' && !hasFailed && before !== after;

  return isChange && isSheetOwn(before) && isSheetOwn(after);
}

/** With nothing edited a save after a refusal does not write over the sheet of X that came back. */
export function judgeReturned(run: Run, event: Event): string | null {
  if (!isWriteOver(event) || isNameOnly(run, event)) {
    return null;
  }

  const { events } = run.meddler;
  const last = events.findLast((other) => {
    return other.path === event.path && other.at < event.at && !isRead(other);
  });

  if (last?.who !== 'outside' || !isRefusedAt(run, event.path, last.at)) {
    return null;
  }

  const isSeen = events.some((other) => {
    const isBetween = other.at > last.at && other.at < event.at;

    return isBetween && isRead(other) && other.path === event.path;
  });
  const reason = isSeen ? reasonToWriteOver(run, event) : 'limit: not seen';

  if (reason !== null) {
    note(run, reason);

    return null;
  }

  return 'nothing is edited, and the sheet that came back was written over';
}

/** A save has found the sheet that came back after a refusal, with nothing edited, and left it as it lay. */
function keptReturned(run: Run, path: string): Event | undefined {
  const events = run.meddler.events.filter((event) => event.path === path);
  const put = events.findLast((event) => event.who === 'outside');

  if (put === undefined || !isSheetOwn(put.after) || !isRefusedAt(run, path, put.at)) {
    return undefined;
  }

  const later = events.filter((event) => event.who === 'window' && event.at > put.at);
  const found = later.find((event) => isSettling(event) && passOf(run, event) !== undefined);

  return later.some(isWriteOver) ? undefined : found;
}

/** The other side of the rule about the returned sheet: how often it had something to judge. */
export function noteReturned(run: Run, { from }: Turn) {
  const found = keptReturned(run, run.room.path(windowFile(run)));

  if (found && run.meddler.events.indexOf(found) >= from) {
    note(run, RETURNED_STAYS);
  }
}

/** The disk cut every save since the refusal short, and none of them wrote the sheet: the last one ends them. */
function isKeptAfterCut({ meddler, openedAt, passes }: Run, path: string, refusedAt: number) {
  const isWritten = meddler.events.some((event) => {
    const isWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

    return isWrite && event.path === path && event.at > refusedAt;
  });

  if (isWritten || refusedAt <= openedAt) {
    return false;
  }

  const earlier = passes.slice(0, -1).filter(({ at }) => at >= refusedAt);
  const isCut = earlier.every(({ at, until }) => {
    return meddler.events.some((event) => event.hasFailed && event.at > at && event.at <= until);
  });

  return earlier.length > 0 && isCut;
}

/** The sheet of X came back after a refusal and lies as it was put, found by this save or by one cut short. */
function isSheetKept(run: Run, path: string) {
  if (keptReturned(run, path) !== undefined) {
    return true;
  }

  const refusal = run.meddler.events.findLast((event) => {
    return event.path === path && isRefusal(run, event);
  });

  return refusal !== undefined && isKeptAfterCut(run, path, refusal.at);
}

/** Beside a sheet kept so the contracts of X stay too, unless edited, lagging behind or refused themselves. */
export function areContractsKept(run: Run, { doc, lies }: Beside, { sheetFile, path }: Seen) {
  const theirs = json<Doc & { formatVersion: number }>(lies);
  const isOfX = theirs?.schemaId === SCHEMA_X.id && theirs.formatVersion !== NEWER;

  if (!isOfX || !isSheetKept(run, sheetFile)) {
    return false;
  }

  const word = run.meddler.events.findLast((event) => {
    const isOwn = event.path === path && event.who === 'window' && !event.hasFailed;
    const isKnown = event.op === 'writeText' || event.op === 'readText';

    return isOwn && (isKnown || isContractsRefusal(run, event));
  });

  return word !== undefined && flat(json(word.after)) === flat(doc);
}
