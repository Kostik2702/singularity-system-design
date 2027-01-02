// The rules about every write of the window.
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import type { Event } from '@tests/storage/stale-project/meddler';
import { OF_SCHEMA_Z } from '@tests/editor/stale-project/move';
import { isContractsCopy, isSheetCopy } from '@tests/editor/stale-project/sheet-copies';
import { CHANGED_COPIED, TAKEN_FOR_OWN, UNSEEN, UNSEEN_CONTRACTS, note } from './counts';
import { last, json, flat, hasLying, entriesIn, sheetOf } from './documents';
import type { Kind } from './draw';
import { judgeReturned } from './sheet-rules';
import type { Sheet, Doc, Change, Judging, Judged, Echo, Run, Turn } from './shapes';
import { bringsBack, isLook, isLookBetween, returns } from './watch';

/** The write takes an edge the sheet lacks out of a contracts file of X. */
function dropsLying(event: Event) {
  const isWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

  if (!isWrite || !event.path.endsWith('.contracts.json')) {
    return false;
  }

  const isDropped = hasLying(event.before) && !hasLying(event.after);

  return isDropped && json<Doc>(event.before)?.schemaId === SCHEMA_X.id;
}

/** A copy of what the write goes over was made before it. */
function isCopiedBefore({ meddler }: Run, event: Event) {
  return meddler.events.some((other) => {
    const isCopy = other.op === 'writeBytes' && isContractsCopy(other.path);

    return isCopy && other.after === event.before && isLookBetween(other, -Infinity, event.at);
  });
}

/** The write at `later` repeats the one at `earlier` in the same call: nothing else was written and nothing failed. */
function isRepeatOf({ meddler }: Run, earlier: Event, later: Event) {
  const between = meddler.events.filter(
    (other) => other.who === 'window' && other.at > earlier.at && other.at < later.at,
  );

  return !between.some((other) => other.hasFailed || ['writeText', 'remove'].includes(other.op));
}

/** After the write and before any mark in project.json the window found something else at its path: not confirmed. */
function isFoundReplaced({ manifest, meddler }: Run, write: Event) {
  const next = meddler.events.find((other) => {
    const isStamp = other.path === manifest && other.op === 'writeText';
    const isRead = other.path === write.path && other.op === 'readBytes';

    return other.at > write.at && (isStamp || isRead);
  });

  return next?.op === 'readBytes' && !next.hasFailed && next.after !== write.after;
}

/**
 * What the window last read into the view or wrote may be written over with no copy. While a write is not
 * confirmed, what was known before it still is.
 */
function isKnownTo(run: Run, event: Event) {
  const confirmed = run.meddler.events.filter(
    (other) =>
      ['readText', 'writeText'].includes(other.op) &&
      json<Doc>(other.after)?.schemaId === SCHEMA_X.id &&
      isLookBetween(other, -Infinity, event.at),
  );
  const prior = last(confirmed);
  const isUnconfirmed =
    prior?.op === 'writeText' && (isRepeatOf(run, prior, event) || isFoundReplaced(run, prior));
  const known = confirmed.slice(isUnconfirmed ? -2 : -1);

  return known.some((other) => flat(json(other.after)) === flat(json(event.before)));
}

function isCopied(
  files: Iterable<[string, string]>,
  content: string | null,
  isCopy: (path: string) => boolean,
) {
  return [...files].some(([path, text]) => isCopy(path) && text === content);
}

function lookBefore({ meddler }: Run, event: Event) {
  return meddler.events.findLast(
    (other) =>
      other.path === event.path && isLook(other) && isLookBetween(other, -Infinity, event.at),
  );
}

/** The read of a write or of the view: the mark of the file is asked right before it. */
function isJudgingRead({ meddler }: Run, read: Event) {
  const prior = meddler.events.findLast((other) => other.who === 'window' && other.at < read.at);
  const isMarked = prior?.op === 'fileMark' && prior.path === read.path;

  return isMarked && read.op.startsWith('read');
}

/**
 * What the write goes over came between the write before it and the ask for the mark that follows: that mark is taken
 * for the one of the own file. Once a write of the contracts has read the file, right after a mark, it is not let
 * through; the write of the sheet reads it too, but only for the schema it is of.
 */
function isTakenForOwn(run: Run, event: Event) {
  const { meddler } = run;
  const isBefore = (other: Event) => other.path === event.path && other.at < event.at;
  const put = meddler.events.findLast((other) => other.who === 'outside' && isBefore(other));

  if (put === undefined) {
    return false;
  }

  const own = meddler.events.filter((other) => other.who === 'window' && isBefore(other));
  const prior = own.findLast((other) => other.at < put.at);
  const later = own.filter((other) => other.at > put.at);
  const isRightAfterWrite = prior?.op === 'writeText' && !prior.hasFailed;
  const isMarked = later[0]?.op === 'fileMark' && !later[0].hasFailed;

  return isRightAfterWrite && isMarked && !later.some((other) => isJudgingRead(run, other));
}

function lostLying(run: Run, event: Event, beside: Map<string, string>): string | null {
  if (!dropsLying(event)) {
    return null;
  }

  if (isCopied(beside, event.before, isContractsCopy)) {
    note(run, 'a lying edge, copied');

    return null;
  }

  if (isTakenForOwn(run, event)) {
    note(run, TAKEN_FOR_OWN);

    return null;
  }

  const look = lookBefore(run, event);

  if (look?.after === event.before) {
    return `the contracts of an edge the sheet lacks are lost, seen by ${look.op}`;
  }

  note(run, UNSEEN);

  return null;
}

/**
 * A file of X with contracts of an edge no sheet has is not written over before a copy of it lies beside.
 * Let through: another program put it there after the window's last look at it.
 */
async function judgeLying(run: Run): Promise<string | null> {
  const beside = await run.meddler.files();
  const since = run.meddler.events.slice(run.judgedEvents);

  run.judgedEvents = run.meddler.events.length;

  for (const event of since) {
    const lost = lostLying(run, event, beside);

    if (lost !== null) {
      return lost;
    }
  }

  return null;
}

function isSheetOfX(event: Event, sheetNow: Sheet | null): sheetNow is Sheet {
  return event.op === 'writeText' && sheetNow?.id === SCHEMA_X.id && sheetNow.layout !== undefined;
}

/** With the autosave off a sheet goes to the disk only when the user asked for it. */
function judgeSheetWrite(run: Run, event: Event, kind?: Kind): string | null {
  const sheetNow = json<Sheet>(event.after);

  if (!isSheetOfX(event, sheetNow)) {
    return null;
  }

  const isSilent = !run.autosave && !run.isSaving && kind !== 'rename X';

  if (isSilent && !run.asked.has(sheetOf(sheetNow))) {
    if (!bringsBack(run, event)) {
      return 'an unsaved sheet was written unasked';
    }

    note(run, 'let: the sheet was edited inside the pass that brings X back');
  }

  run.asked.add(sheetOf(sheetNow));

  return null;
}

function judgeListing(run: Run, event: Event, index: number): string | null {
  const now = entriesIn(event.after).find((listed) => listed.id === SCHEMA_X.id);

  if (now === undefined || !returns(run).includes(event)) {
    return null;
  }

  // Rule (e): X does not come to project.json without its file; what went after the last look is not seen
  const sheetFile = run.room.path(now.file);
  const upto = run.meddler.events.slice(0, index);
  const there = upto.findLast((other) => other.path === sheetFile);
  const sheet = there === undefined ? run.first.schemaText : there.after;

  // A file that cannot be read is taken for one that is there
  if (sheet === null && there?.who === 'window' && !there.hasFailed) {
    return 'X is in project.json without x.json';
  }

  note(run, 'X came back');

  return null;
}

function sightsBefore({ manifest, meddler }: Run, event: Event) {
  const put = meddler.events.findLast(
    (other) => other.path === event.path && other.who === 'outside' && other.at < event.at,
  )!;
  // A write decides by what its own pass has read, and a pass begins with project.json
  const pass =
    meddler.events.findLast(
      (other) => other.path === manifest && other.op === 'readText' && other.at < event.at,
    )?.at ?? 0;
  const looks = meddler.events.filter(
    (other) => other.path === event.path && isLook(other) && isLookBetween(other, pass, event.at),
  );

  return { put, looks };
}

/** Why the contracts may be written over with no copy of them; null: they may not. */
function reasonToSpare(run: Run, event: Event): string | null {
  const after = json<object>(event.after);

  // The same document in other bytes: nothing of it is lost
  if (after !== null && flat(after) === flat(json(event.before))) {
    return 'let: the same contracts in other bytes';
  }

  return isKnownTo(run, event)
    ? 'let: the contracts were read or written by the window itself'
    : null;
}

function judgeCopy(
  run: Run,
  event: Event,
  { owner, isContractsPath, isSettled, files }: Change,
): string | null {
  const hasCopy = isContractsPath
    ? isCopiedBefore(run, event)
    : isCopied(files, event.before, isSheetCopy);

  if (!hasCopy) {
    return `${event.path} of ${owner} is lost`;
  }

  note(run, owner === SCHEMA_X.id && !isSettled ? CHANGED_COPIED : 'copied');

  return null;
}

function judgeChange(run: Run, event: Event, change: Change): string | null {
  const { owner, isNewer, isContractsPath } = change;

  if (isContractsPath && isTakenForOwn(run, event)) {
    note(run, TAKEN_FOR_OWN);

    return null;
  }

  if (owner === SCHEMA_Z.id || isNewer) {
    return `${isNewer ? 'a newer file' : 'the file of Z'} was changed`;
  }

  const spared = isContractsPath ? reasonToSpare(run, event) : null;

  if (spared !== null) {
    note(run, spared);

    return null;
  }

  return judgeCopy(run, event, change);
}

function ownerOf(content: string | null, isContractsPath: boolean) {
  return isContractsPath ? json<Doc>(content)?.schemaId : json<Sheet>(content)?.id;
}

function isDeletionOfX(event: Event, kind: Kind | undefined) {
  return kind === 'delete X' && event.op === 'remove';
}

/** All that a deletion of X may take of what another program laid: a file that names X, a newer one too. */
function isOfDeletedX(event: Event, isContractsPath: boolean) {
  return ownerOf(event.before, isContractsPath) === SCHEMA_X.id;
}

function judgeForeign(run: Run, event: Event, { kind, isSettled, files }: Judging): string | null {
  if (event.path.endsWith('.bak.json')) {
    return 'a copy was changed';
  }

  const isContractsPath = event.path.endsWith('.contracts.json');
  const owner = ownerOf(event.before, isContractsPath);
  const isNewer = json<{ formatVersion: number }>(event.before)?.formatVersion === 99;

  const isDeletion = isDeletionOfX(event, kind);

  if (isDeletion && isOfDeletedX(event, isContractsPath)) {
    return null;
  }

  const { put, looks } = sightsBefore(run, event);
  const isLooked = looks.some((other) => other.at > put.at);

  if (!isLooked) {
    // Edited or not, the contracts ask for the mark or read the file in the very pass that writes them
    if (isContractsPath && looks.length === 0) {
      return 'contracts were written unseen';
    }

    // Put there after the last look: it cannot be seen
    note(run, isContractsPath ? UNSEEN_CONTRACTS : 'limit: not seen');

    return null;
  }

  // A copy of it does not excuse the deletion: a file of another schema stays where it lies, in the project or not
  if (isDeletion) {
    return `${event.path} of ${owner} went with X`;
  }

  return judgeChange(run, event, { owner, isNewer, isContractsPath, isSettled, files });
}

/** Another program laid the contracts that the write goes over; they may be old ones of this very window. */
function isPutOverContracts({ meddler }: Run, event: Event) {
  const isWrite = event.op === 'writeText' && event.path.endsWith('.contracts.json');
  const change = meddler.events.findLast((other) => {
    const isChange = ['touch', 'writeText', 'remove'].includes(other.op) && !other.hasFailed;

    return other.path === event.path && isChange && other.at < event.at;
  });

  return isWrite && change?.who === 'outside';
}

/** The write goes over what this window did not lay there. */
function isOverForeign(run: Run, event: Event) {
  if (event.before === null || event.before === event.after) {
    return false;
  }

  return run.foreign.has(event.before) || isPutOverContracts(run, event);
}

function judgeEvent(run: Run, event: Event, judging: Judged): string | null {
  const { manifest, room } = run;
  const isDone = event.who === 'window' && !event.hasFailed && /^(write|remove)/.test(event.op);

  if (!isDone) {
    return null;
  }

  const unasked = judgeSheetWrite(run, event, judging.kind);

  if (unasked !== null) {
    return unasked;
  }

  const overReturned = judgeReturned(run, event);

  if (overReturned !== null) {
    return overReturned;
  }

  if (event.path === manifest) {
    return judgeListing(run, event, judging.index);
  }

  if (event.path === room.path(OF_SCHEMA_Z[1])) {
    return 'the contracts of Z were written';
  }

  return isOverForeign(run, event) ? judgeForeign(run, event, judging) : null;
}

function judgeTwin(run: Run, made: Event[], { event, i }: Echo): string | null {
  const twins = made.slice(0, i).filter((other) => other.after === event.after);

  if (twins.length === 0) {
    return null;
  }

  const prior = run.meddler.events.findLast(
    (other) => other.who === 'window' && other.op !== 'list' && other.at < event.at,
  );
  const isUnread = prior?.op === 'readBytes' && prior.hasFailed;

  if (!isUnread || !twins.some((other) => other.path === prior.path)) {
    return 'two copies of the same bytes';
  }

  note(run, 'let: the earlier copy could not be read');

  return null;
}

function judgeCopies(run: Run, files: Map<string, string>): string | null {
  const { foreign, meddler } = run;
  const copies = [...files].filter(([file]) => isContractsCopy(file)).map(([, content]) => content);
  const theirs = copies.filter((content) => foreign.has(content));

  if (new Set(theirs).size === theirs.length) {
    return null;
  }

  // A second copy is let through only when the last thing the window did before writing it, folder listing aside,
  // was a refused read of an earlier copy of the same bytes: it could not know them
  const made = meddler.events.filter((event) => {
    const isWritten = event.who === 'window' && event.op === 'writeBytes' && !event.hasFailed;
    const isForeignCopy = isContractsCopy(event.path) && foreign.has(event.after!);

    return isWritten && isForeignCopy && files.has(event.path);
  });

  if (made.length !== theirs.length) {
    return 'two copies of the same bytes';
  }

  for (const [i, event] of made.entries()) {
    const twin = judgeTwin(run, made, { event, i });

    if (twin !== null) {
      return twin;
    }
  }

  return null;
}

/** What one action did to files that are not its own, and how much it did. */
export async function judgeEvents(
  run: Run,
  { from, isSettled, step }: Turn,
): Promise<string | null> {
  const lost = await judgeLying(run);

  if (lost !== null) {
    return lost;
  }

  const events = run.meddler.events.slice(from);
  const own = events.filter((event) => event.who === 'window');

  if (own.length > 160) {
    return `${own.length} calls`;
  }

  const files = await run.meddler.files();

  for (const [i, event] of events.entries()) {
    const judging = { kind: step.kind, isSettled, files, index: from + i };
    const wrong = judgeEvent(run, event, judging);

    if (wrong !== null) {
      return wrong;
    }
  }

  const twins = judgeCopies(run, files);

  if (twins !== null) {
    return twins;
  }

  const nowOfOther = await run.room.get(OF_SCHEMA_Z[1]);

  if (nowOfOther !== run.ofSchemaZ) {
    return 'the contracts of Z changed';
  }

  return null;
}

export function isWriteOfX({ manifest, renames }: Run, event: Event) {
  const isRename = renames.has(event) && !event.path.endsWith('.contracts.json');
  const ids = [json<Sheet>(event.after)?.id, json<Doc>(event.after)?.schemaId];

  return !isRename && event.path !== manifest && ids.includes(SCHEMA_X.id);
}
