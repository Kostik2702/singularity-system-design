// The rules about what the window writes its sheet over: what it does not know lies in a copy beside, byte for byte,
// what it knows is never copied. What it knows is counted from the calls alone: the text it has opened X with, the one
// it wrote last and the one whose write landed with an error.
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import type { Event } from '@tests/storage/stale-project/meddler';
import { isSheetCopy } from '@tests/editor/stale-project/sheet-copies';
import { KNOWN_NOT_COPIED, SHEET_COPIED, UNSEEN_SHEET, note } from './counts';
import { flat, json } from './documents';
import { hasLandedWithError, partOf } from './landing';
import type { Run, SheetKnowledge, SheetFile, Turn } from './shapes';
import { isNameOnly } from './sheet-rules';

interface NamedSheet extends SheetFile {
  name: string;
}

const NEWER = 99;

export function nothingKnown(): SheetKnowledge {
  return {
    judgedCount: 0,
    confirmed: null,
    attempted: null,
    beforeWrite: null,
    erasures: [],
  };
}

function isOfX(content: string | null): boolean {
  return json<SheetFile>(content)?.id === SCHEMA_X.id;
}

/** The same bytes, or the same document; the name counts unless the file has the one that the window writes. */
function isSame(lying: string, known: string | null, windowName: string | undefined): boolean {
  if (lying === known) {
    return true;
  }

  const [one, other] = [json<NamedSheet>(lying), json<NamedSheet>(known)];

  if (one === null || other === null) {
    return false;
  }

  const name = one.name === windowName ? one.name : other.name;

  return flat(one) === flat({ ...other, name });
}

/** Another program laid the file after the last look of the window at it. */
function isUnseen({ meddler }: Run, write: Event): boolean {
  const earlier = meddler.events.filter(({ path, at }) => path === write.path && at < write.at);
  const put = earlier.findLast(({ who }) => who === 'outside');
  const look = earlier.findLast(
    ({ who, op, hasFailed }) => who === 'window' && !hasFailed && op.startsWith('read'),
  );

  return (put?.at ?? 0) > (look?.at ?? 0);
}

function copiesOf({ meddler }: Run, content: string): Event[] {
  return meddler.events.filter((event) => {
    const isMade = event.op === 'writeBytes' && !event.hasFailed && isSheetCopy(event.path);

    return isMade && event.after === content;
  });
}

/** The sheet of another schema, or one of a newer application. */
function isForbidden(sheet: SheetFile | null): boolean {
  return sheet?.id !== undefined && (sheet.id !== SCHEMA_X.id || sheet.formatVersion === NEWER);
}

function isKnownBy(run: Run, lying: string, written: string | null): boolean {
  const { confirmed, attempted, beforeWrite } = run.sheetKnowledge;
  const windowName = json<NamedSheet>(written)?.name;

  return [confirmed, attempted, beforeWrite, written].some((text) =>
    isSame(lying, text, windowName),
  );
}

function judgeErasure(run: Run, write: Event, files: ReadonlyMap<string, string>): string | null {
  const { erasures } = run.sheetKnowledge;
  const lying = write.before;

  if (lying === null || lying === write.after) {
    return null;
  }

  if (isUnseen(run, write)) {
    note(run, UNSEEN_SHEET);

    return null;
  }

  if (isKnownBy(run, lying, write.after)) {
    note(run, KNOWN_NOT_COPIED);

    return null;
  }

  const sheet = json<SheetFile>(lying);

  if (isForbidden(sheet)) {
    return `a sheet that is not to be touched was written over: ${sheet?.id}`;
  }

  const since = erasures.findLast(({ content }) => content === lying)?.at ?? 0;
  const isCopied = copiesOf(run, lying).some(
    ({ at, path }) => at > since && at < write.at && files.get(path) === lying,
  );

  if (!isCopied) {
    return 'an unknown sheet was written over with no copy';
  }

  erasures.push({
    content: lying,
    at: write.at,
    hasAnswered: !run.landings.events.has(write),
  });
  note(run, SHEET_COPIED);

  return null;
}

/** A copy is of what the window did not know, and there are no more of them than such files were laid. */
function judgeCopyMade(run: Run, made: Event): string | null {
  const content = made.after ?? '';
  const { confirmed, attempted } = run.sheetKnowledge;
  const listed = run.stage.session
    .getSnapshot()
    .project.manifest.schemas.find(({ id }) => id === SCHEMA_X.id);

  if ([confirmed, attempted].some((text) => isSame(content, text, listed?.name))) {
    return 'a sheet the window knows was copied';
  }

  const laidCount = run.meddler.events.filter(
    (event) => event.after === content && !isSheetCopy(event.path) && event.op !== 'readBytes',
  ).length;

  // The copy landed with an error, so the repeat could not know of it: an accepted limit
  const allowance = [...run.landings.events].filter(({ after }) => after === content).length;

  return copiesOf(run, content).filter(({ at }) => at <= made.at).length > laidCount + allowance
    ? 'two copies of one sheet laid once'
    : null;
}

/** The window opened X: only the opening of a diagram reads a sheet as text. */
function isOpening({ op, after, path }: Event): boolean {
  return op === 'readText' && partOf(path) === 'the sheet' && isOfX(after);
}

function learn(run: Run, event: Event): void {
  const knowledge = run.sheetKnowledge;
  const part = partOf(event.path);

  if (isOpening(event)) {
    Object.assign(knowledge, { confirmed: event.after, attempted: null, beforeWrite: null });
  } else if (event.op === 'writeText' && part === 'the record') {
    knowledge.beforeWrite = null;
  } else if (event.op === 'writeText' && part === 'the sheet' && isOfX(event.after)) {
    if (run.landings.events.has(event)) {
      knowledge.attempted = event.after;
    } else {
      knowledge.beforeWrite = knowledge.confirmed;
      knowledge.confirmed = event.after;
      knowledge.attempted = null;
    }
  }
}

function noteRefusal(run: Run, event: Event): void {
  const { hasFailed, op, path } = event;
  const part = partOf(path);

  if (hasFailed && part !== 'another file') {
    note(run, `refused before: ${op.startsWith('read') ? 'the read of ' : ''}${part}`);
  } else if (hasLandedWithError(run.landings, event)) {
    note(run, `refused after: ${part}`);
  }
}

/** A save went over a copied version in this step: a bar stands and names a copy that is there. */
function judgeBar(run: Run, { from, step }: Turn, files: ReadonlyMap<string, string>) {
  const since = run.meddler.events[from]?.at ?? Infinity;
  // Nothing is said while no write has answered that the sheet lies there
  const isToldOf = run.sheetKnowledge.erasures.some(
    ({ at, hasAnswered }) => at >= since && hasAnswered,
  );

  if (step.kind !== 'save' || !isToldOf) {
    return null;
  }

  const bar = run.stage.session.getSnapshot().sheetAside;
  const isNamed = bar !== null && isSheetCopy(bar.path) && files.has(bar.path);

  return isNamed ? null : 'a version was copied and written over, and no bar names the copy';
}

function judgeWrite(run: Run, event: Event, files: ReadonlyMap<string, string>): string | null {
  if (event.op === 'writeText' && partOf(event.path) === 'the sheet' && isOfX(event.after)) {
    return judgeErasure(run, event, files);
  }

  return event.op === 'writeBytes' && isSheetCopy(event.path) ? judgeCopyMade(run, event) : null;
}

export async function judgeSheetCopies(run: Run, turn: Turn): Promise<string | null> {
  const files = await run.meddler.files();
  const events = run.meddler.events.slice(run.sheetKnowledge.judgedCount);

  run.sheetKnowledge.judgedCount = run.meddler.events.length;

  for (const event of events) {
    if (event.who !== 'window') {
      continue;
    }

    noteRefusal(run, event);

    // The name that a rename writes into a sheet makes it neither known nor unknown
    if (event.hasFailed || isNameOnly(run, event)) {
      continue;
    }

    const wrong = judgeWrite(run, event, files);

    if (wrong !== null) {
      return wrong;
    }

    learn(run, event);
  }

  return judgeBar(run, turn, files);
}
