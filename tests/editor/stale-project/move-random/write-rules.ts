// @vitest-environment node
// The rules about every write of the window.
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import type { Event } from '@tests/storage/stale-project/meddler';
import { OF_SCHEMA_Z } from '@tests/editor/stale-project/move';
import { UNSEEN } from './counts';
import { json, flat, hasLying, entriesIn } from './documents';
import type { Kind } from './draw';
import type { Sheet, Doc, Change, Judging, Echo } from './shapes';
import type { WatchPart } from './watch';

export function createWriteRules(scope: WatchPart) {
  const {
    asked,
    autosave,
    bringsBack,
    first,
    foreign,
    isLookBetween,
    manifest,
    meddler,
    note,
    ofSchemaZ,
    renames,
    returns,
    room,
    saving,
    sheetOf,
  } = scope;

  /**
   * A file of X with contracts of an edge no sheet has is not written over before a copy of it lies beside.
   * Let through: another program put it there after the window's last look at it.
   */
  const judged = { now: 0 };
  /** The write takes an edge the sheet lacks out of a contracts file of X. */
  const dropsLying = (event: Event) => {
    const isWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

    if (!isWrite || !event.path.endsWith('.contracts.json')) {
      return false;
    }

    const isDropped = hasLying(event.before) && !hasLying(event.after);

    return isDropped && json<Doc>(event.before)?.schemaId === SCHEMA_X.id;
  };

  const isCopied = (files: Iterable<[string, string]>, content: string | null) =>
    [...files].some(([path, text]) => path.endsWith('.bak.json') && text === content);

  const lookBefore = (event: Event) =>
    meddler.now.events.findLast(
      (other) =>
        other.path === event.path &&
        other.op.startsWith('read') &&
        isLookBetween(other, -Infinity, event.at),
    );

  const lostLying = (event: Event, beside: Map<string, string>): string | null => {
    if (!dropsLying(event)) {
      return null;
    }

    if (isCopied(beside, event.before)) {
      note('a lying edge, copied');

      return null;
    }

    const look = lookBefore(event);

    if (look?.after === event.before) {
      return `the contracts of an edge the sheet lacks are lost, seen by ${look.op}`;
    }

    note(UNSEEN);

    return null;
  };

  const judgeLying = async (): Promise<string | null> => {
    const beside = await meddler.now.files();
    const since = meddler.now.events.slice(judged.now);

    judged.now = meddler.now.events.length;

    for (const event of since) {
      const lost = lostLying(event, beside);

      if (lost !== null) {
        return lost;
      }
    }

    return null;
  };

  const isSheetOfX = (event: Event, sheetNow: Sheet | null): sheetNow is Sheet =>
    event.op === 'writeText' && sheetNow?.id === SCHEMA_X.id && sheetNow.layout !== undefined;

  /** With the autosave off a sheet goes to the disk only when the user asked for it. */
  const judgeSheetWrite = (event: Event, kind?: Kind): string | null => {
    const sheetNow = json<Sheet>(event.after);

    if (!isSheetOfX(event, sheetNow)) {
      return null;
    }

    const isSilent = !autosave && !saving.isSet && kind !== 'rename X';

    if (isSilent && !asked.has(sheetOf(sheetNow))) {
      if (!bringsBack(event)) {
        return 'an unsaved sheet was written unasked';
      }

      note('let: the sheet was edited inside the pass that brings X back');
    }

    asked.add(sheetOf(sheetNow));

    return null;
  };

  /** `index`: the place of the write among all the events. */
  const judgeListing = (event: Event, index: number): string | null => {
    const now = entriesIn(event.after).find((listed) => listed.id === SCHEMA_X.id);

    if (now === undefined || !returns().includes(event)) {
      return null;
    }

    // Rule (e): X does not come to project.json without its file; what went after the last look is not seen
    const sheetFile = room.path(now.file);
    const upto = meddler.now.events.slice(0, index);
    const there = upto.findLast((other) => other.path === sheetFile);
    const sheet = there === undefined ? first.schemaText : there.after;

    // A file that cannot be read is taken for one that is there
    if (sheet === null && there?.who === 'window' && !there.hasFailed) {
      return 'X is in project.json without x.json';
    }

    note('X came back');

    return null;
  };

  const sightsBefore = (event: Event) => {
    const put = meddler.now.events.findLast(
      (other) => other.path === event.path && other.who === 'outside' && other.at < event.at,
    )!;
    // A write decides by what its own pass has read, and a pass begins with project.json
    const pass =
      meddler.now.events.findLast(
        (other) => other.path === manifest && other.op === 'readText' && other.at < event.at,
      )?.at ?? 0;
    const looks = meddler.now.events.filter(
      (other) =>
        other.path === event.path &&
        other.op.startsWith('read') &&
        isLookBetween(other, pass, event.at),
    );

    return { put, looks };
  };

  const judgeChange = (
    event: Event,
    { owner, isNewer, isContractsPath, isSettled, files }: Change,
  ) => {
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
      note('let: the same contracts in other bytes');

      return null;
    }

    if (!isCopied(files, event.before)) {
      return `${event.path} of ${owner} is lost`;
    }

    note('copied');

    return null;
  };

  const ownerOf = (content: string | null, isContractsPath: boolean) =>
    isContractsPath ? json<Doc>(content)?.schemaId : json<Sheet>(content)?.id;

  const judgeForeign = (event: Event, { kind, isSettled, files }: Judging): string | null => {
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

    const { put, looks } = sightsBefore(event);
    const isLooked = looks.some((other) => other.at > put.at);

    // Nobody edited the contracts here, so the file is read before it is written
    if (!isLooked) {
      const isUnseen = isContractsPath && looks.length === 0;

      if (isSettled && isUnseen) {
        return 'contracts nobody changed were written unseen';
      }

      // Put there after the look, or edited contracts over a file that came before the first save: neither can be seen
      note('limit: not seen');

      return null;
    }

    return judgeChange(event, { owner, isNewer, isContractsPath, isSettled, files });
  };

  const judgeEvent = (event: Event, index: number, judging: Judging): string | null => {
    const isDone = event.who === 'window' && !event.hasFailed && /^(write|remove)/.test(event.op);

    if (!isDone) {
      return null;
    }

    const unasked = judgeSheetWrite(event, judging.kind);

    if (unasked !== null) {
      return unasked;
    }

    if (event.path === manifest) {
      return judgeListing(event, index);
    }

    if (event.path === room.path(OF_SCHEMA_Z[1])) {
      return 'the contracts of Z were written';
    }

    const isForeignLost =
      event.before !== null && event.before !== event.after && foreign.has(event.before);

    return isForeignLost ? judgeForeign(event, judging) : null;
  };

  const judgeTwin = (made: Event[], { event, i }: Echo): string | null => {
    const twins = made.slice(0, i).filter((other) => other.after === event.after);

    if (twins.length === 0) {
      return null;
    }

    const prior = meddler.now.events.findLast(
      (other) => other.who === 'window' && other.op !== 'list' && other.at < event.at,
    );
    const isUnread = prior?.op === 'readBytes' && prior.hasFailed;

    if (!isUnread || !twins.some((other) => other.path === prior.path)) {
      return 'two copies of the same bytes';
    }

    note('let: the earlier copy could not be read');

    return null;
  };

  const judgeCopies = (files: Map<string, string>): string | null => {
    const copies = [...files]
      .filter(([file]) => file.endsWith('.bak.json'))
      .map(([, content]) => content);
    const theirs = copies.filter((content) => foreign.has(content));

    if (new Set(theirs).size === theirs.length) {
      return null;
    }

    // A second copy is let through only when the last thing the window did before writing it, folder listing aside,
    // was a refused read of an earlier copy of the same bytes: it could not know them
    const made = meddler.now.events.filter((event) => {
      const isWritten = event.who === 'window' && event.op === 'writeBytes' && !event.hasFailed;
      const isForeignCopy = event.path.endsWith('.bak.json') && foreign.has(event.after!);

      return isWritten && isForeignCopy && files.has(event.path);
    });

    if (made.length !== theirs.length) {
      return 'two copies of the same bytes';
    }

    for (const [i, event] of made.entries()) {
      const twin = judgeTwin(made, { event, i });

      if (twin !== null) {
        return twin;
      }
    }

    return null;
  };

  /** What one action did to files that are not its own, and how much it did. */
  const judgeEvents = async (
    from: number,
    isSettled: boolean,
    kind?: Kind,
  ): Promise<string | null> => {
    const lost = await judgeLying();

    if (lost !== null) {
      return lost;
    }

    const events = meddler.now.events.slice(from);
    const own = events.filter((event) => event.who === 'window');

    if (own.length > 160) {
      return `${own.length} calls`;
    }

    const files = await meddler.now.files();

    for (const [i, event] of events.entries()) {
      const wrong = judgeEvent(event, from + i, { kind, isSettled, files });

      if (wrong !== null) {
        return wrong;
      }
    }

    const twins = judgeCopies(files);

    if (twins !== null) {
      return twins;
    }

    const nowOfOther = await room.get(OF_SCHEMA_Z[1]);

    if (nowOfOther !== ofSchemaZ) {
      return 'the contracts of Z changed';
    }

    return null;
  };

  const isWriteOfX = (event: Event) => {
    const isRename = renames.has(event) && !event.path.endsWith('.contracts.json');
    const ids = [json<Sheet>(event.after)?.id, json<Doc>(event.after)?.schemaId];

    return !isRename && event.path !== manifest && ids.includes(SCHEMA_X.id);
  };

  return { ...scope, judgeEvents, isWriteOfX };
}

export type WriteRulesPart = ReturnType<typeof createWriteRules>;
