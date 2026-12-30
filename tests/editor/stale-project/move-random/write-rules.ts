// The rules about every write of the window.
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import type { Event } from '@tests/storage/stale-project/meddler';
import { OF_SCHEMA_Z } from '@tests/editor/stale-project/move';
import { UNSEEN, note } from './counts';
import { json, flat, hasLying, entriesIn, sheetOf } from './documents';
import type { Kind } from './draw';
import type { Sheet, Doc, Change, Judging, Judged, Echo, Run, Turn } from './shapes';
import { bringsBack, isLookBetween, returns } from './watch';

/** The write takes an edge the sheet lacks out of a contracts file of X. */
function dropsLying(event: Event) {
  const isWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

  if (!isWrite || !event.path.endsWith('.contracts.json')) {
    return false;
  }

  const isDropped = hasLying(event.before) && !hasLying(event.after);

  return isDropped && json<Doc>(event.before)?.schemaId === SCHEMA_X.id;
}

function isCopied(files: Iterable<[string, string]>, content: string | null) {
  return [...files].some(([path, text]) => path.endsWith('.bak.json') && text === content);
}

function lookBefore({ meddler }: Run, event: Event) {
  return meddler.events.findLast(
    (other) =>
      other.path === event.path &&
      other.op.startsWith('read') &&
      isLookBetween(other, -Infinity, event.at),
  );
}

function lostLying(run: Run, event: Event, beside: Map<string, string>): string | null {
  if (!dropsLying(event)) {
    return null;
  }

  if (isCopied(beside, event.before)) {
    note(run, 'a lying edge, copied');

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
    (other) =>
      other.path === event.path &&
      other.op.startsWith('read') &&
      isLookBetween(other, pass, event.at),
  );

  return { put, looks };
}

function judgeChange(
  run: Run,
  event: Event,
  { owner, isNewer, isContractsPath, isSettled, files }: Change,
) {
  if (owner === SCHEMA_Z.id || isNewer) {
    return `${isNewer ? 'a newer file' : 'the file of Z'} was changed`;
  }

  if (owner === SCHEMA_X.id && !isSettled) {
    // The edited contracts of X replace the ones of X
    return null;
  }

  // The same document in other bytes: nothing of it is lost
  const after = json<object>(event.after);

  if (isContractsPath && after !== null && flat(after) === flat(json(event.before))) {
    note(run, 'let: the same contracts in other bytes');

    return null;
  }

  if (!isCopied(files, event.before)) {
    return `${event.path} of ${owner} is lost`;
  }

  note(run, 'copied');

  return null;
}

function ownerOf(content: string | null, isContractsPath: boolean) {
  return isContractsPath ? json<Doc>(content)?.schemaId : json<Sheet>(content)?.id;
}

function judgeForeign(run: Run, event: Event, { kind, isSettled, files }: Judging): string | null {
  if (event.path.endsWith('.bak.json')) {
    return 'a copy was changed';
  }

  const isContractsPath = event.path.endsWith('.contracts.json');
  const owner = ownerOf(event.before, isContractsPath);
  const isNewer = json<{ formatVersion: number }>(event.before)?.formatVersion === 99;

  // The user deleted X here: its files go, and so does one of no schema that the deletion knows
  if (kind === 'delete X' && event.op === 'remove') {
    return null;
  }

  const { put, looks } = sightsBefore(run, event);
  const isLooked = looks.some((other) => other.at > put.at);

  // Nobody edited the contracts here, so the file is read before it is written
  if (!isLooked) {
    const isUnseen = isContractsPath && looks.length === 0;

    if (isSettled && isUnseen) {
      return 'contracts nobody changed were written unseen';
    }

    // Put there after the look, or edited contracts over a file that came before the first save: neither can be seen
    note(run, 'limit: not seen');

    return null;
  }

  return judgeChange(run, event, { owner, isNewer, isContractsPath, isSettled, files });
}

function judgeEvent(run: Run, event: Event, judging: Judged): string | null {
  const { foreign, manifest, room } = run;
  const isDone = event.who === 'window' && !event.hasFailed && /^(write|remove)/.test(event.op);

  if (!isDone) {
    return null;
  }

  const unasked = judgeSheetWrite(run, event, judging.kind);

  if (unasked !== null) {
    return unasked;
  }

  if (event.path === manifest) {
    return judgeListing(run, event, judging.index);
  }

  if (event.path === room.path(OF_SCHEMA_Z[1])) {
    return 'the contracts of Z were written';
  }

  const isForeignLost =
    event.before !== null && event.before !== event.after && foreign.has(event.before);

  return isForeignLost ? judgeForeign(run, event, judging) : null;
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
  const copies = [...files]
    .filter(([file]) => file.endsWith('.bak.json'))
    .map(([, content]) => content);
  const theirs = copies.filter((content) => foreign.has(content));

  if (new Set(theirs).size === theirs.length) {
    return null;
  }

  // A second copy is let through only when the last thing the window did before writing it, folder listing aside,
  // was a refused read of an earlier copy of the same bytes: it could not know them
  const made = meddler.events.filter((event) => {
    const isWritten = event.who === 'window' && event.op === 'writeBytes' && !event.hasFailed;
    const isForeignCopy = event.path.endsWith('.bak.json') && foreign.has(event.after!);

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
