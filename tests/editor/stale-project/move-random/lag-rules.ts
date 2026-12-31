// The rule about an edit that a good write has put on the disk and the user has undone since.
import { contractsFileOf } from '@/storage/projects';
import type { Event } from '@tests/storage/stale-project/meddler';
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import { docOf } from '@tests/editor/stale-project/move';
import { LAG_LEFT, LAG_UNRECORDED, LAG_WAITS, note } from './counts';
import { flat, json } from './documents';
import { isNameOnly, isSheetOwn, sheetIn } from './sheet-rules';
import type { Doc, Part, Run } from './shapes';
import { sheetInWindow, windowFile } from './watch';

function contractsIn(content: string | null) {
  const doc = json<Doc>(content);

  return doc?.schemaId === SCHEMA_X.id ? flat(doc) : null;
}

/** What the window holds of X, and how to read the same out of a file. */
function partsOf(run: Run): Part[] {
  const file = windowFile(run);
  const doc = docOf(run.stage);
  const sheet: Part = {
    name: 'sheet',
    path: run.room.path(file),
    now: sheetInWindow(run),
    read: (content) => (isSheetOwn(content) ? sheetIn(content) : null),
  };

  if (doc === null) {
    return [sheet];
  }

  const path = run.room.path(contractsFileOf(file));

  return [sheet, { name: 'contracts', path, now: flat(doc), read: contractsIn }];
}

/** The last write of the part, when the window holds something else and has not found that on the disk since. */
function laggingWrite(run: Run, { path, now, read }: Part): Event | undefined {
  const word = run.meddler.events.findLast((event) => {
    const isKnown = event.who === 'window' && event.path === path && event.at > run.openedAt;

    if (!isKnown || event.hasFailed || isNameOnly(run, event)) {
      return false;
    }

    return event.op === 'writeText' || (event.op.startsWith('read') && read(event.after) === now);
  });

  return word?.op === 'writeText' && read(word.after) !== now ? word : undefined;
}

/** The write was a good one: its record in project.json followed, and nothing failed on the way. */
function isRecorded({ manifest, meddler }: Run, write: Event) {
  const next = meddler.events.find((event) => {
    const isLater = event.who === 'window' && event.at > write.at;
    const isRecord = event.path === manifest && event.op === 'writeText';

    return isLater && (event.hasFailed || isRecord);
  });

  return next !== undefined && !next.hasFailed;
}

/** "saved" is not said while the disk was last given an edit that is undone, refused since or not. */
export function judgeLag(run: Run): string | null {
  for (const part of partsOf(run)) {
    const lagging = laggingWrite(run, part);

    if (lagging === undefined || run.leftLagging.has(lagging)) {
      continue;
    }

    if (!isRecorded(run, lagging)) {
      note(run, LAG_UNRECORDED);
      continue;
    }

    if (run.bare === null) {
      return `saved, and the last ${part.name} written has an edit that is undone`;
    }

    note(run, LAG_LEFT);
    run.leftLagging.add(lagging);
  }

  return null;
}

/** The other side of the rule: how often the disk lagged while nothing was edited. */
export function noteLag(run: Run) {
  const { hasUnsavedSchema: isSheetDirty, hasUnsavedContracts: isDocDirty } = run.stage.editor();
  const lagging = partsOf(run).filter((part) => {
    const isDirty = part.name === 'sheet' ? isSheetDirty : isDocDirty;

    return !isDirty && laggingWrite(run, part) !== undefined;
  });

  for (const { name } of lagging) {
    note(run, `${LAG_WAITS}: ${name}`);
  }
}
