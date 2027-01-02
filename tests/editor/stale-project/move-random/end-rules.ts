// The rules about what lies on the disk when the window has said its word.
import { contractsFileOf } from '@/storage/projects';
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import type { RawEntry } from '@tests/storage/stale-project/support';
import type { Event } from '@tests/storage/stale-project/meddler';
import { docOf } from '@tests/editor/stale-project/move';
import { LANDED_UNDONE, note } from './counts';
import { last, json, flat, sheetOf } from './documents';
import type { Sheet, Doc, Beside, Written, Seen, Begun, Run } from './shapes';
import {
  changes,
  foundSheet,
  hasX,
  isManifestCall,
  returns,
  sheetInWindow,
  isUnedited,
  windowFile,
  wroteSheet,
} from './watch';
import { judgeLag } from './lag-rules';
import { areContractsKept, judgeRefused } from './sheet-rules';
import { isWriteOfX } from './write-rules';

/** The record went after that save: what lay beside the sheet and stayed is remembered all the same. */
async function rememberLeft(run: Run, doc: ReturnType<typeof docOf>) {
  const [windowSheetPath, windowContractsFile] = [
    run.room.path(windowFile(run)),
    run.room.path(contractsFileOf(windowFile(run))),
  ];
  const lies = (await run.meddler.files()).get(windowContractsFile);
  const isSame = run.bare !== null && run.bare.contracts === run.stage.editor().contractsRevision;

  const isOwnThere = isSame && json<Doc>(lies)?.schemaId === SCHEMA_X.id;

  if (doc === null || !isOwnThere || !foundSheet(run, windowSheetPath)) {
    return;
  }

  if (changes(run, windowContractsFile)?.who === 'outside' && flat(json(lies)) !== flat(doc)) {
    note(run, 'let: what lay there stays, the record is gone since');
    run.left = { there: lies!, doc: flat(doc) };
  }
}

async function judgeGivenUp(run: Run, outside: number): Promise<string | null> {
  const ofX = run.meddler.events.findLast((event) => {
    const isWritten = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

    return isWritten && isWriteOfX(run, event);
  });

  if (ofX === undefined || ofX.at < outside) {
    return null;
  }

  const isBack = run.meddler.events.some(
    (event) =>
      event.at > run.givenUpAt && isManifestCall(run, event, 'writeText') && hasX(event.after),
  );

  if (ofX.at > run.givenUpAt || isBack) {
    return 'saved, X is not in the project';
  }

  const there = json<Sheet>(await run.room.get(windowFile(run)).catch(() => null));

  if (there?.id !== SCHEMA_X.id || sheetOf(there) !== sheetInWindow(run)) {
    return 'saved, X was given up, and the sheet on the disk is not of the window';
  }

  note(run, 'saved, X was given up');

  return null;
}

function isOtherSheet({ stage }: Run, there: Sheet | null) {
  const { schema } = stage.editor();

  return (
    there?.edges[0]!.from.node !== schema.edges[0]!.from.node ||
    there?.layout.nodes.n_1.x !== schema.layout.nodes.n_1!.x
  );
}

function isLeftAsIs(run: Run, { doc, lies, put }: Beside) {
  // As that save left it, until the contracts are edited or written
  const isOutside = doc !== null && put?.who === 'outside';

  if (!isOutside || run.left === null) {
    return false;
  }

  return run.left.there === lies && run.left.doc === flat(doc);
}

function judgeBegunOver(
  run: Run,
  { doc, lies, put }: Beside,
  { sheetFile, began }: Begun,
): string | null {
  // The sheet is of this save, and these contracts lay there when it began
  const isLaidBefore = run.meddler.events.indexOf(put as Event) < began.from;
  const hasWritten = run.meddler.events.slice(began.from).some(wroteSheet(run, sheetFile));

  const isOfThisSave = isUnedited(run) && isLaidBefore && hasWritten;

  if (isOfThisSave && flat(json(lies)) !== flat(doc)) {
    return 'saved, other contracts lie beside the sheet of this save';
  }

  return 'go on';
}

/** A refused ask for the mark hides nothing: the file is read all the same. */
function isBlinding({ hasFailed, op }: Event) {
  return hasFailed && op !== 'fileMark';
}

/** `go on`: nothing is decided by what lies there. */
function judgeLaid(run: Run, { doc, lies, put }: Beside, sheetFile: string): string | null {
  const isOfX = json<Doc>(lies)?.schemaId === SCHEMA_X.id;

  if (!isOfX || run.bare === null || put === undefined) {
    return 'go on';
  }

  const isAsAsked = run.bare.contracts === run.stage.editor().contractsRevision;

  if (isAsAsked && foundSheet(run, sheetFile)) {
    if (flat(json(lies)) === flat(doc)) {
      return null;
    }

    note(run, 'saved, what lay there stays');
    run.left = { there: lies ?? '', doc: flat(doc) };

    return null;
  }

  return judgeBegunOver(run, { doc, lies, put }, { sheetFile, began: run.bare });
}

function judgeWritten(
  run: Run,
  { doc, lies }: Beside,
  { path, outside, isCameBack }: Written,
): string | null {
  const isBlind = run.meddler.events.some(
    (event) => isBlinding(event) && event.path === path && event.at > outside,
  );

  if (flat(json(lies)) !== flat(doc) && !isBlind) {
    return 'saved, the contracts on the disk are others';
  }

  note(run, isCameBack ? 'saved, X came back' : 'saved');

  return null;
}

function lastWrite(ours: Event[]) {
  return ours.findLast((event) => event.op === 'writeText')?.at ?? 0;
}

/** Put right after the window wrote the file, in the same action. */
function isRacedPut({ starts }: Run, put: Event | undefined, wrote: number) {
  if (put?.who !== 'outside' || wrote <= 0 || put.at <= wrote) {
    return false;
  }

  return !starts.some((at) => at >= wrote && at < put.at);
}

function isPutAfter(put: Event | undefined, { back, ours }: { back: number; ours: Event[] }) {
  return (put?.at ?? 0) >= Math.max(back, last(ours)?.at ?? 0);
}

function isLeftBeside(run: Run, beside: Beside, seen: Seen) {
  const { doc, lies } = beside;

  if (doc === null || !areContractsKept(run, beside, seen)) {
    return false;
  }

  note(run, 'saved, what lay beside the returned sheet stays');
  run.left = { there: lies ?? '', doc: flat(doc) };

  return true;
}

function judgeOthers(run: Run, beside: Beside, seen: Seen): string | null {
  const { put } = beside;
  const { path, back } = seen;
  const ours = run.meddler.events.filter(
    (event) => event.who === 'window' && event.path === path && !event.hasFailed,
  );
  const wrote = lastWrite(ours);

  const isUnseen = isRacedPut(run, put, wrote) || isPutAfter(put, { back, ours });

  if (isUnseen || isLeftBeside(run, beside, seen)) {
    return null;
  }

  return 'saved, the contracts of the window are not beside X';
}

/** The window wrote the file last, or X came back after all the other program did. */
function judgeOwnLast(run: Run, beside: Beside, { path, outside, back }: Seen): string | null {
  const isCameBack = back > outside;
  const isOwnLast =
    changes(run, path)?.who === 'window' || (isCameBack && !isUnseenAt(run, path, back));

  if (beside.doc === null || !isOwnLast) {
    return null;
  }

  return judgeWritten(run, beside, { path, outside, isCameBack });
}

function judgeContracts(run: Run, beside: Beside, seen: Seen): string | null {
  const { doc, put } = beside;
  const { files, sheetFile, path } = seen;

  if (isLeftAsIs(run, beside)) {
    return null;
  }

  const isOfBare = run.bare !== null && put?.who === 'outside';
  const laid = doc !== null && isOfBare ? judgeLaid(run, beside, sheetFile) : 'go on';

  if (laid !== 'go on') {
    return laid;
  }

  const wrong = judgeOwnLast(run, beside, seen);

  if (wrong !== null) {
    return wrong;
  }

  // "saved" means the contracts of the window lie beside X, unless another program put a file there after all the
  // window did with it, or right after its write, in the gap before the write of project.json
  if (doc === null) {
    return null;
  }

  if (flat(json(files.get(path))) !== flat(doc)) {
    return judgeOthers(run, beside, seen);
  }

  note(run, 'saved, the contracts lie beside X');

  return null;
}

/** Rule (a): the window says "saved". */
export async function judgeSaved(run: Run, doc: ReturnType<typeof docOf>): Promise<string | null> {
  const outside = run.meddler.events.findLast((event) => event.who === 'outside')?.at ?? 0;
  const entry = (await run.room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);
  const refused = await judgeRefused(run, entry?.file ?? windowFile(run));
  const unsaved = refused ?? judgeLag(run);

  if (unsaved !== null) {
    return unsaved;
  }

  if (entry === undefined) {
    await rememberLeft(run, doc);

    return judgeGivenUp(run, outside);
  }

  return judgeEntry(run, doc, { outside, entry });
}

/** Put there between the last look at the file and the write of project.json, or that look failed: unseen. */
function isUnseenAt({ meddler }: Run, path: string, back: number) {
  const look = meddler.events.findLast((event) => {
    const isTelling = event.op === 'fileMark' ? !event.hasFailed : event.op !== 'exists';

    return event.path === path && isTelling && event.at < back;
  });

  return look !== undefined && (look.who === 'outside' || look.hasFailed);
}

function isOwnSheet(run: Run, sheetFile: string) {
  return !run.isSheetTheirs && changes(run, sheetFile)?.who === 'window';
}

/** The window was told that the write failed, and the edit was undone since: that alone is let. */
function judgeOtherSheet(run: Run, sheetFile: string): string | null {
  const write = changes(run, sheetFile);

  if (write !== undefined && run.landings.events.has(write)) {
    note(run, LANDED_UNDONE);

    return null;
  }

  return 'saved, the sheet on the disk is another';
}

async function judgeEntry(
  run: Run,
  doc: ReturnType<typeof docOf>,
  { outside, entry }: { outside: number; entry: RawEntry },
): Promise<string | null> {
  const [sheetFile, windowContractsPath] = [
    run.room.path(entry.file),
    run.room.path(contractsFileOf(entry.file)),
  ];
  const back = last(returns(run))?.at ?? 0;
  const files = await run.meddler.files();
  const sheet = json<Sheet>(files.get(sheetFile));
  const isBackBare = back > outside && sheet?.id !== SCHEMA_X.id;

  if (isBackBare && !isUnseenAt(run, sheetFile, back)) {
    return 'saved, X came back without its schema';
  }

  if (isOwnSheet(run, sheetFile) && isOtherSheet(run, sheet)) {
    return judgeOtherSheet(run, sheetFile);
  }

  const lies = files.get(windowContractsPath);
  const put = changes(run, windowContractsPath);
  const path = windowContractsPath;

  return judgeContracts(run, { doc, lies, put }, { files, sheetFile, path, outside, back });
}

export function isHalf(sheet: Sheet, doc: Doc) {
  return (
    (sheet.edges[0]!.from.node !== 'n_1') !== (doc.edges.e_1?.[0]?.responsibility.from !== 'A')
  );
}

/** Another program has had the last word on one of the two files. */
function isTheirs(run: Run, sheetFile: string, contractsPath: string) {
  const isTheirSheet = run.isSheetTheirs || changes(run, sheetFile)?.who === 'outside';

  return isTheirSheet || changes(run, contractsPath)?.who === 'outside';
}

/** Rule (b): after "Don't save" the disk has no half of a reversal that this window wrote. */
export async function judgeLeft(run: Run): Promise<string | null> {
  const file = windowFile(run);
  const [sheetFile, windowContractsPath] = [
    run.room.path(file),
    run.room.path(contractsFileOf(file)),
  ];

  if (isTheirs(run, sheetFile, windowContractsPath)) {
    return null;
  }

  const files = await run.meddler.files();
  const [sheet, doc] = [
    json<Sheet>(files.get(sheetFile)),
    json<Doc>(files.get(windowContractsPath)),
  ];

  if (sheet === null || doc === null) {
    return null;
  }

  if (run.isHalfLoaded && isHalf(sheet, doc)) {
    note(run, 'let: the pair was a half when it was loaded');

    return null;
  }

  note(run, 'left with a whole pair');

  return isHalf(sheet, doc) === run.isHalfLoaded
    ? null
    : 'left, and a half of the reversal is on the disk';
}
