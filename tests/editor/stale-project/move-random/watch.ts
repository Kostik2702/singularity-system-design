// What the run has seen so far: the saves asked for, the looks at the disk and the hand of the user.
import { vi } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import type { Event } from '@tests/storage/stale-project/meddler';
import { docOf } from '@tests/editor/stale-project/move';
import { note } from './counts';
import { json, entriesIn, sheetOf } from './documents';
import type { Hand } from './draw';
import type { Sheet, OwnEcho, Replacement, Run } from './shapes';

export function saveAsked(run: Run) {
  const { autosave, meddler, stage } = run;
  const {
    hasUnsavedSchema: isSchemaDirty,
    hasUnsavedContracts: isContractsDirty,
    schemaRevision,
    contractsRevision,
  } = stage.editor();
  const isIdle = stage.open().persistence.underWay() === null;
  const isUntouched = isIdle && !isSchemaDirty && !isContractsDirty;

  if (isUntouched && isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: autosave })) {
    run.bare = {
      from: meddler.events.length,
      schema: schemaRevision,
      contracts: contractsRevision,
    };
  }

  return stage.save();
}

/** Nothing is edited since that save was asked for. */
export function isUnedited(run: Run): boolean {
  return (
    run.bare?.schema === run.stage.editor().schemaRevision &&
    run.bare.contracts === run.stage.editor().contractsRevision
  );
}

/** A save wrote the sheet; a rename only puts the name into the one that lies there. */
export function wroteSheet({ renames }: Run, sheetFile: string) {
  return (event: Event) => {
    const isWindowWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

    return isWindowWrite && event.path === sheetFile && !renames.has(event);
  };
}

function readsX(event: Event, sheetFile: string) {
  const isRead = event.path === sheetFile && event.op.startsWith('read');

  return isRead && json<Sheet>(event.after)?.id === SCHEMA_X.id;
}

function isReplaced({ meddler }: Run, sheetFile: string, { mine, event }: Replacement) {
  return meddler.events.some((other) => {
    const isBetween = other.at > mine.at && other.at < event.at;

    return other.who === 'outside' && other.path === sheetFile && isBetween;
  });
}

/** A sheet written by this very save counts as found only by the pass after a refusal of project.json. */
function isOwnEcho(run: Run, sheetFile: string, echo: OwnEcho): boolean {
  const { own, event, i } = echo;
  const mineAt = own.slice(0, i).findLastIndex(wroteSheet(run, sheetFile));
  const isRefused = () =>
    own.slice(mineAt, i).some((other) => other.path === run.manifest && other.hasFailed);

  const mine = own[mineAt];

  if (mine === undefined || isRefused()) {
    return false;
  }

  // Unless another program has replaced it since
  if (!isReplaced(run, sheetFile, { mine, event })) {
    return true;
  }

  note(run, 'let: the sheet of this save was replaced before it was read');

  return false;
}

/** The last pass of that save has found the sheet of X on the disk; what it wrote there after is a later edit. */
export function foundSheet(
  run: Run,
  sheetFile: string,
  { isStillNeeded } = { isStillNeeded: isUnedited(run) },
) {
  const wrote = wroteSheet(run, sheetFile);

  if (run.bare === null) {
    return false;
  }

  const own = run.meddler.events.slice(run.bare.from).filter((event) => event.who === 'window');

  return own.some((event, i) => {
    if (!readsX(event, sheetFile) || isOwnEcho(run, sheetFile, { own, event, i })) {
      return false;
    }

    return !isStillNeeded || !own.slice(i).some(wrote);
  });
}

export function endPasses({ meddler, passes }: Run) {
  for (const pass of passes) {
    pass.until = Math.min(pass.until, meddler.now());
  }
}

export function follow(run: Run) {
  const { persistence, store } = run.stage.open();

  if (run.followed === persistence) {
    return;
  }

  run.followed = persistence;

  persistence.subscribe(() => {
    const at = run.meddler.now();

    if (persistence.status === 'saving') {
      const isDirty = store.getState().hasUnsavedSchema;

      run.passes.push({ at, isDirty, sheet: sheetInWindow(run), until: Infinity });
    } else {
      endPasses(run);
    }
  });
}

export function isLookBetween(other: Event, after: number, before: number) {
  const isBetween = other.at > after && other.at < before;

  return other.who === 'window' && !other.hasFailed && isBetween;
}

/** The window learnt what lies there: it read the file, or asked its mark, which tells a changed one from its own. */
export function isLook({ op, path }: Event) {
  return op.startsWith('read') || (op === 'fileMark' && path.endsWith('.contracts.json'));
}

function showsLoss({ manifest }: Run, other: Event, path: string) {
  const isListWithout = other.path === manifest && other.op === 'readText' && !hasX(other.after);
  const isNoFile = other.path === path && other.op.startsWith('read') && other.after === null;

  return isListWithout || isNoFile;
}

export function bringsBack(run: Run, event: Event) {
  const pass = run.passes.findLast((earlier) => earlier.at < event.at);

  if (pass === undefined || pass.isDirty) {
    return false;
  }

  const looks = run.meddler.events.filter((other) => isLookBetween(other, pass.at, event.at));

  return looks.some((other) => showsLoss(run, other, event.path));
}

/** The user in the middle of an action; `isSaving` while one that asks for a save runs. */
export function hand(run: Run, what: Hand) {
  const { stage } = run;

  if (stage.session.getSnapshot().session === null || stage.open().schemaId !== SCHEMA_X.id) {
    return;
  }

  note(run, `meanwhile: ${what}`);

  if (what === 'sheet') {
    run.title += 1;
    stage.move(run.title + 500);
  }

  if (what === 'field' && docOf(stage) !== null) {
    run.title += 1;
    stage.retitle(`t${run.title}`);
  }

  if (what === 'reverse' && docOf(stage) !== null) {
    stage.reverse();
  }

  if (what === 'undo') {
    stage.editor().undo();
  }

  if (what !== 'save') {
    return;
  }

  run.isSaving = true;
  void saveAsked(run);
}

function isChange(event: Event) {
  return event.who === 'outside' || (/^(write|remove)/.test(event.op) && !event.hasFailed);
}

export function changes({ meddler }: Run, path: string): Event | undefined {
  return meddler.events.findLast((event) => event.path === path && isChange(event));
}

export function hasX(content: string | null) {
  return entriesIn(content).some((listed) => listed.id === SCHEMA_X.id);
}

export function isManifestCall({ manifest }: Run, event: Event, op: string) {
  const isOwnManifest = event.who === 'window' && event.path === manifest;

  return isOwnManifest && event.op === op && !event.hasFailed;
}

/** The window read project.json without X and put X there; what went after that reading it could not see. */
export function returns(run: Run) {
  const { events } = run.meddler;

  return events.filter((event, i) => {
    if (!isManifestCall(run, event, 'writeText')) {
      return false;
    }

    const read = events.slice(0, i).findLast((other) => isManifestCall(run, other, 'readText'));

    return !hasX(read?.after ?? null) && hasX(event.after);
  });
}

export async function wait(promise: Promise<unknown>, ms = 30_000): Promise<boolean> {
  let isDone = false;

  promise.then(
    () => {
      isDone = true;
    },
    () => {
      isDone = true;
    },
  );

  for (let spent = 0; !isDone && spent < ms; spent += 5) {
    await vi.advanceTimersByTimeAsync(5);
  }

  return isDone;
}

export async function rest(run: Run) {
  await vi.advanceTimersByTimeAsync(run.autosave ? 1200 : 5);

  if (run.stage.session.getSnapshot().session !== null) {
    await wait(Promise.resolve(run.stage.open().persistence.underWay()));
  }
}

export function sheetInWindow({ stage }: Run) {
  return sheetOf(stage.editor().schema as unknown as Sheet);
}

export function windowFile({ stage }: Run) {
  return (
    stage.session
      .getSnapshot()
      .project.manifest.schemas.find((listedEntry) => listedEntry.id === SCHEMA_X.id)?.file ??
    SCHEMA_X.file
  );
}
