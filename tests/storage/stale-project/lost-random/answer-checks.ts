// The rules a run keeps for the answer of an operation, accepted or refused, and the judgement of a whole operation.
import { contractsFileOf } from '@/storage/projects';
import { writtenBy } from '@tests/storage/stale-project/meddler';
import type { Event } from '@tests/storage/stale-project/meddler';
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import type { RawEntry } from '@tests/storage/stale-project/support';
import {
  wrongCount,
  wrongChanges,
  blindWrite,
  wrongCopy,
  type Looks,
  looksOf,
  wrongLostWrite,
  isQuietWrite,
  wrongLost,
} from './file-checks';
import {
  keysIn,
  entriesIn,
  isBackup,
  last,
  type Judged,
  type View,
  viewOf,
  note,
  reads,
  isTouchedAfter,
} from './view';

/** An accepted write of X or of its contracts. */
interface Accepted {
  entry: RawEntry;
  /** The ids project.json listed when the write last read it. */
  had: Set<string>;
  stamp: Event;
  lastRead: Event;
}

/** The contracts file under the entry of an accepted write, and the look the write gave it. */
interface Under {
  path: string;
  lastWrite: Event;
  check: Event | undefined;
  isListedBefore: boolean;
}

function wrongUnder(view: View, { path, lastWrite, check, isListedBefore }: Under): string | null {
  const there = view.files.get(path) ?? null;

  if (!isTouchedAfter(view, lastWrite.path, lastWrite.at)) {
    return path !== lastWrite.path || there !== lastWrite.after
      ? 'accepted, the contracts are not there'
      : null;
  }

  if (isListedBefore) {
    note(view, 'limit: the entry was whole');
  } else if (check === undefined) {
    return 'the entry came back without a look at the contracts';
  } else if (check.hasFailed) {
    note(view, 'the check could not be read');
  } else if (isTouchedAfter(view, path, check.at)) {
    note(view, 'limit: after the check');
  } else if (there !== lastWrite.after) {
    return `the entry is back, the contracts are not`;
  }

  return null;
}

function wrongContractsThere(view: View, { entry, had, stamp, lastRead }: Accepted): string | null {
  const path = view.world.path(contractsFileOf(entry.file));
  const lastWrite = last(view.contracts)!;
  const check = last(reads(view, path, { from: lastRead.at, to: stamp.at }));
  const isListedBefore = had.has(SCHEMA_X.id);
  const wrong = wrongUnder(view, { path, lastWrite, check, isListedBefore });

  if (wrong !== null) {
    return wrong;
  }

  if (view.tries.length === 2) {
    note(view, 'saved by the repeat');
  }

  if (!isListedBefore && check === undefined) {
    return 'no check of the contracts';
  }

  return isListedBefore && check !== undefined ? 'a check though the entry was there' : null;
}

function wrongRestored(view: View, back: string[]): string | null {
  const { otherSaid } = view;

  if (JSON.stringify(otherSaid.restored ?? []) !== JSON.stringify(back)) {
    return `restored says ${otherSaid.restored?.join()}, the disk ${back.join()}`;
  }

  return 'restored' in otherSaid && back.length === 0 ? 'an empty restored' : null;
}

// `restored` is what the write brought back, against the file it had read
function broughtBack(view: View, stamp: Event, { had, isFilled }: Brought): string[] {
  const now = entriesIn(stamp.after).map((listedEntry) => listedEntry.id);
  const back = now.filter((id) => !had.has(id) && id !== view.created);

  if (isFilled && !back.includes(SCHEMA_X.id)) {
    back.push(SCHEMA_X.id);
    note(view, 'x.json was put under a whole entry');
  }

  return back;
}

interface Brought {
  had: Set<string>;
  isFilled: boolean;
}

function wrongAccepted(view: View, { stamp, lastRead, isFilled }: Looks): string | null {
  if (stamp === undefined || lastRead === undefined) {
    return 'accepted without project.json';
  }

  const had = new Set(entriesIn(lastRead.after).map((listedEntry) => listedEntry.id));
  const back = broughtBack(view, stamp, { had, isFilled });

  const wrong = wrongRestored(view, back);

  if (wrong !== null) {
    return wrong;
  }

  if (back.includes(SCHEMA_X.id)) {
    note(view, 'X came back');
  }

  if (view.kind !== 'save' && !view.isOfContracts) {
    return null;
  }

  const entry = entriesIn(stamp.after).find((listedEntry) => listedEntry.id === SCHEMA_X.id);

  if (entry === undefined) {
    return 'accepted, but there is no entry of X';
  }

  return view.isOfContracts ? wrongContractsThere(view, { entry, had, stamp, lastRead }) : null;
}

/** The last write of contracts, and whether its bytes are on the disk. */
function lastContracts({ contracts, files }: View) {
  const lastWrite = last(contracts);
  const path = lastWrite?.path ?? '';
  const isThere = lastWrite !== undefined && files.get(path) === lastWrite.after;

  return { lastWrite, path, isThere };
}

function wrongWritten(view: View): string | null {
  const { otherSaid } = view;
  const { lastWrite, path, isThere } = lastContracts(view);

  if (otherSaid.isWritten === undefined) {
    return 'a refusal without `written`';
  }

  if (!otherSaid.isWritten) {
    const isDenied = isThere && otherSaid.isRepeated !== true;

    return isDenied ? 'the first pass wrote, and said it did not' : null;
  }

  if (!isThere && !isTouchedAfter(view, path, lastWrite?.at ?? 0)) {
    return 'said to be written, not on the disk';
  }

  return lastWrite === undefined ? 'said to be written, never was' : null;
}

// After a repeat the answer is what lies on the disk
function wrongAfterRepeat(view: View): string | null {
  const { otherSaid, events, files, world, kind } = view;
  const { is } = writtenBy({
    events,
    files,
    dir: world.dir,
    schemaId: SCHEMA_X.id,
    isUnreadable: kind === 'contracts',
  });

  if (is === undefined) {
    note(view, 'changed after the last look');
  } else if (otherSaid.isWritten === is) {
    note(view, `repeat refused: written ${is}`);
  } else {
    return `written is ${otherSaid.isWritten}, the disk says ${is}`;
  }

  return null;
}

function wrongRefusedContracts(view: View): string | null {
  const { otherSaid, tries, mine, manifest } = view;
  const wrong = wrongWritten(view) ?? (otherSaid.isRepeated ? wrongAfterRepeat(view) : null);

  if (wrong !== null) {
    return wrong;
  }

  if (otherSaid.isRepeated) {
    note(view, `repeat refused: ${otherSaid.error!.code}`);
  }

  const isSaidRepeated = otherSaid.isRepeated === true;
  const hasRepeated = tries.length === 2 || isRepeated(mine, manifest);

  return isSaidRepeated === hasRepeated ? null : `repeated is ${otherSaid.isRepeated}`;
}

// A repeat answers for itself: one that stopped before it wrote says that the file has moved instead
function wrongPutSheet(view: View): string | null {
  const { otherSaid, wrote } = view;
  const writes = wrote.filter((event) => keysIn(event.after).id === SCHEMA_X.id);
  const isStopped = otherSaid.error!.hasSchemaMoved === true && writes.length < 2;

  if (isStopped) {
    note(view, 'the repeat stopped before x.json');
  } else if (otherSaid.error!.isSchemaLost !== true) {
    return 'x.json was put where there was none, and the refusal does not say so';
  }

  note(view, 'x.json was put, and refused');

  return null;
}

function wrongRefused(view: View, { stamp, isFilled }: Looks): string | null {
  const { otherSaid } = view;

  if ('restored' in otherSaid || 'isLost' in otherSaid) {
    return 'signs of a success in a refusal';
  }

  if (stamp !== undefined) {
    return 'refused, but project.json was written';
  }

  const wrong = isFilled ? wrongPutSheet(view) : null;

  if (wrong !== null) {
    return wrong;
  }

  return view.isOfContracts ? wrongRefusedContracts(view) : null;
}

function wrongAnswer(view: View, looks: Looks): string | null {
  const { otherSaid, kind } = view;

  if (!otherSaid.ok) {
    return wrongRefused(view, looks);
  }

  const isLostWrite = kind === 'contracts' && otherSaid.isLost === true;

  return isLostWrite && looks.stamp === undefined
    ? wrongLostWrite(view, looks.lastRead)
    : wrongAccepted(view, looks);
}

/** What is wrong with one operation, or null. */
export function judge(judged: Judged): string | null {
  const view = viewOf(judged);
  const early = wrongCount(view) ?? wrongChanges(view) ?? blindWrite(view) ?? wrongCopy(view);

  if (early !== null) {
    return early;
  }

  const looks = looksOf(view);
  const copies = view.wrote.filter((event) => isBackup(event.path)).map((event) => event.after);

  if (new Set(copies).size !== copies.length) {
    return 'two copies of the same bytes';
  }

  const wrong = wrongAnswer(view, looks);

  if (wrong !== null) {
    return wrong;
  }

  return isQuietWrite(view) ? wrongLost(view) : null;
}

/** The operation read project.json for its place a second time: more than the place and the stamp of one pass. */
function isRepeated(mine: readonly Event[], manifest: string): boolean {
  return mine.filter((event) => event.op === 'readText' && event.path === manifest).length > 2;
}
