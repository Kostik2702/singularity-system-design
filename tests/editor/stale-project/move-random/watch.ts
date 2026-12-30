// @vitest-environment node
// What the run has seen so far: the saves asked for, the looks at the disk and the hand of the user.
import { vi } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import type { Event } from '@tests/storage/stale-project/meddler';
import { docOf } from '@tests/editor/stale-project/move';
import { json, entriesIn } from './documents';
import type { Hand } from './draw';
import type { Sheet, Echo } from './shapes';
import type { ScenePart } from './scene';

export function createWatch(scope: ScenePart) {
  const { autosave, bare, manifest, meddler, note, renames, stage, title } = scope;

  const saveAsked = () => {
    const {
      hasUnsavedSchema: isSchemaDirty,
      hasUnsavedContracts: isContractsDirty,
      schemaRevision,
      contractsRevision,
    } = stage.editor();
    const isIdle = stage.open().persistence.underWay() === null;
    const isUntouched = isIdle && !isSchemaDirty && !isContractsDirty;

    if (isUntouched && isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: autosave })) {
      bare.now = {
        from: meddler.now.events.length,
        schema: schemaRevision,
        contracts: contractsRevision,
      };
    }

    return stage.save();
  };

  /** Nothing is edited since that save was asked for. */
  const unedited = () =>
    bare.now?.schema === stage.editor().schemaRevision &&
    bare.now.contracts === stage.editor().contractsRevision;
  /** A save wrote the sheet; a rename only puts the name into the one that lies there. */
  const wroteSheet = (sheetFile: string) => (event: Event) => {
    const isWindowWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

    return isWindowWrite && event.path === sheetFile && !renames.has(event);
  };

  const readsX = (event: Event, sheetFile: string) => {
    const isRead = event.path === sheetFile && event.op.startsWith('read');

    return isRead && json<Sheet>(event.after)?.id === SCHEMA_X.id;
  };

  const isReplaced = (sheetFile: string, mineAt: Event, event: Event) =>
    meddler.now.events.some((other) => {
      const isBetween = other.at > mineAt.at && other.at < event.at;

      return other.who === 'outside' && other.path === sheetFile && isBetween;
    });

  /** A sheet written by this very save counts as found only by the pass after a refusal of project.json. */
  const isOwnEcho = (sheetFile: string, own: Event[], { event, i }: Echo): boolean => {
    const mineAt = own.slice(0, i).findLastIndex(wroteSheet(sheetFile));
    const isRefused = () =>
      own.slice(mineAt, i).some((other) => other.path === manifest && other.hasFailed);

    const mine = own[mineAt];

    if (mine === undefined || isRefused()) {
      return false;
    }

    // Unless another program has replaced it since
    if (!isReplaced(sheetFile, mine, event)) {
      return true;
    }

    note('let: the sheet of this save was replaced before it was read');

    return false;
  };

  /** The last pass of that save has found the sheet of X on the disk; what it wrote there after is a later edit. */
  const foundSheet = (sheetFile: string, { isStillNeeded } = { isStillNeeded: unedited() }) => {
    const wrote = wroteSheet(sheetFile);

    if (bare.now === null) {
      return false;
    }

    const own = meddler.now.events.slice(bare.now.from).filter((event) => event.who === 'window');

    return own.some((event, i) => {
      if (!readsX(event, sheetFile) || isOwnEcho(sheetFile, own, { event, i })) {
        return false;
      }

      return !isStillNeeded || !own.slice(i).some(wrote);
    });
  };

  /**
   * When a save began and whether the sheet was edited by then: with autosave off, a silent pass that brings X back
   * takes an edit made inside it along, one that begins over an edited sheet must not.
   */
  const passes: { at: number; isDirty: boolean }[] = [];
  const followed: { now: unknown } = { now: null };
  const follow = () => {
    const { persistence, store } = stage.open();

    if (followed.now === persistence) {
      return;
    }

    followed.now = persistence;

    persistence.subscribe(() => {
      if (persistence.status === 'saving') {
        passes.push({ at: meddler.now.now(), isDirty: store.getState().hasUnsavedSchema });
      }
    });
  };

  const isLookBetween = (other: Event, after: number, before: number) => {
    const isBetween = other.at > after && other.at < before;

    return other.who === 'window' && !other.hasFailed && isBetween;
  };

  const showsLoss = (other: Event, path: string) => {
    const isListWithout = other.path === manifest && other.op === 'readText' && !hasX(other.after);
    const isNoFile = other.path === path && other.op.startsWith('read') && other.after === null;

    return isListWithout || isNoFile;
  };

  const bringsBack = (event: Event) => {
    const pass = passes.findLast((earlier) => earlier.at < event.at);

    if (pass === undefined || pass.isDirty) {
      return false;
    }

    const looks = meddler.now.events.filter((other) => isLookBetween(other, pass.at, event.at));

    return looks.some((other) => showsLoss(other, event.path));
  };

  /** The user in the middle of an action; `isSaving` while one that asks for a save runs. */
  const saving = { isSet: false };
  const hand = (what: Hand) => {
    if (stage.session.getSnapshot().session === null || stage.open().schemaId !== SCHEMA_X.id) {
      return;
    }

    note(`meanwhile: ${what}`);

    if (what === 'sheet') {
      stage.move((title.now += 1) + 500);
    }

    if (what === 'field' && docOf(stage) !== null) {
      stage.retitle(`t${(title.now += 1)}`);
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

    saving.isSet = true;
    void saveAsked();
  };

  const isChange = (event: Event) =>
    event.who === 'outside' || (/^(write|remove)/.test(event.op) && !event.hasFailed);
  const changes = (path: string): Event | undefined =>
    meddler.now.events.findLast((event) => event.path === path && isChange(event));
  const hasX = (content: string | null) =>
    entriesIn(content).some((listed) => listed.id === SCHEMA_X.id);
  /**
   * X was left by "Don't save" after its entry was taken out, so what was written before promises no entry,
   * until this window writes X anew or puts the entry back. The sheet on the disk is still judged.
   */
  const givenUpAt = { now: 0 };
  const lacking = {} as { isSet: boolean };
  /** The window read project.json without X and put X there; what went after that reading it could not see. */
  const isManifestCall = (event: Event, op: string) => {
    const isOwnManifest = event.who === 'window' && event.path === manifest;

    return isOwnManifest && event.op === op && !event.hasFailed;
  };

  const returns = () =>
    meddler.now.events.filter((event, i) => {
      if (!isManifestCall(event, 'writeText')) {
        return false;
      }

      const read = meddler.now.events
        .slice(0, i)
        .findLast((other) => isManifestCall(other, 'readText'));

      return !hasX(read?.after ?? null) && hasX(event.after);
    });
  const wait = async (promise: Promise<unknown>, ms = 30_000): Promise<boolean> => {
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
  };

  const rest = async () => {
    await vi.advanceTimersByTimeAsync(autosave ? 1200 : 5);

    if (stage.session.getSnapshot().session !== null) {
      await wait(Promise.resolve(stage.open().persistence.underWay()));
    }
  };

  return {
    ...scope,
    saveAsked,
    unedited,
    wroteSheet,
    foundSheet,
    follow,
    isLookBetween,
    bringsBack,
    saving,
    hand,
    changes,
    hasX,
    givenUpAt,
    lacking,
    isManifestCall,
    returns,
    wait,
    rest,
  };
}

export type WatchPart = ReturnType<typeof createWatch>;
