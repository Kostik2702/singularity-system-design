// @vitest-environment node
// The rules about what lies on the disk when the window has said its word.
import { contractsFileOf } from '@/storage/projects';
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import type { RawEntry } from '@tests/storage/stale-project/support';
import type { Event } from '@tests/storage/stale-project/meddler';
import { docOf } from '@tests/editor/stale-project/move';
import { REFUSED } from './counts';
import { last, json, flat } from './documents';
import type { Sheet, Doc, Beside, Written, Others, Refusal, Seen, Begun } from './shapes';
import type { WriteRulesPart } from './write-rules';

export function createEndRules(scope: WriteRulesPart) {
  const {
    bare,
    changes,
    foundSheet,
    givenUpAt,
    hasX,
    inWindow,
    isManifestCall,
    isWriteOfX,
    left,
    meddler,
    note,
    returns,
    room,
    sheetOf,
    stage,
    starts,
    theirSheet,
    unedited,
    windowFile,
    wroteSheet,
  } = scope;

  /** The record went after that save: what lay beside the sheet and stayed is remembered all the same. */
  const rememberLeft = async (doc: ReturnType<typeof docOf>) => {
    const [windowSheetPath, windowContractsFile] = [
      room.path(windowFile()),
      room.path(contractsFileOf(windowFile())),
    ];
    const lies = (await meddler.now.files()).get(windowContractsFile);
    const isSame = bare.now !== null && bare.now.contracts === stage.editor().contractsRevision;

    const isOwnThere = isSame && json<Doc>(lies)?.schemaId === SCHEMA_X.id;

    if (doc === null || !isOwnThere || !foundSheet(windowSheetPath)) {
      return;
    }

    if (changes(windowContractsFile)?.who === 'outside' && flat(json(lies)) !== flat(doc)) {
      note('let: what lay there stays, the record is gone since');
      left.now = { there: lies!, doc: flat(doc) };
    }
  };

  const judgeGivenUp = async (outside: number): Promise<string | null> => {
    const ofX = meddler.now.events.findLast((event) => {
      const isWritten = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

      return isWritten && isWriteOfX(event);
    });

    if (ofX === undefined || ofX.at < outside) {
      return null;
    }

    const isBack = meddler.now.events.some(
      (event) =>
        event.at > givenUpAt.now && isManifestCall(event, 'writeText') && hasX(event.after),
    );

    if (ofX.at > givenUpAt.now || isBack) {
      return 'saved, X is not in the project';
    }

    const there = json<Sheet>(await room.get(windowFile()).catch(() => null));

    if (there?.id !== SCHEMA_X.id || sheetOf(there) !== inWindow()) {
      return 'saved, X was given up, and the sheet on the disk is not of the window';
    }

    note('saved, X was given up');

    return null;
  };

  const isOtherSheet = (there: Sheet | null) => {
    const { schema } = stage.editor();

    return (
      there?.edges[0]!.from.node !== schema.edges[0]!.from.node ||
      there?.layout.nodes.n_1.x !== schema.layout.nodes.n_1!.x
    );
  };

  const isLeftAsIs = ({ doc, lies, put }: Beside) => {
    // As that save left it, until the contracts are edited or written
    const isOutside = doc !== null && put?.who === 'outside';

    if (!isOutside || left.now === null) {
      return false;
    }

    return left.now.there === lies && left.now.doc === flat(doc);
  };

  const judgeBegunOver = (
    { doc, lies, put }: Beside,
    { sheetFile, began }: Begun,
  ): string | null => {
    // The sheet is of this save, and these contracts lay there when it began
    const isLaidBefore = meddler.now.events.indexOf(put as Event) < began.from;
    const hasWritten = meddler.now.events.slice(began.from).some(wroteSheet(sheetFile));

    const isOfThisSave = unedited() && isLaidBefore && hasWritten;

    if (isOfThisSave && flat(json(lies)) !== flat(doc)) {
      return 'saved, other contracts lie beside the sheet of this save';
    }

    return 'go on';
  };

  /** `go on`: nothing is decided by what lies there. */
  const judgeLaid = ({ doc, lies, put }: Beside, sheetFile: string): string | null => {
    const isOfX = json<Doc>(lies)?.schemaId === SCHEMA_X.id;

    if (!isOfX || bare.now === null || put === undefined) {
      return 'go on';
    }

    const isAsAsked = bare.now.contracts === stage.editor().contractsRevision;

    if (isAsAsked && foundSheet(sheetFile)) {
      if (flat(json(lies)) === flat(doc)) {
        return null;
      }

      note('saved, what lay there stays');
      left.now = { there: lies ?? '', doc: flat(doc) };

      return null;
    }

    return judgeBegunOver({ doc, lies, put }, { sheetFile, began: bare.now });
  };

  const judgeWritten = (
    { doc, lies }: Beside,
    { path, outside, isCameBack }: Written,
  ): string | null => {
    const isBlind = meddler.now.events.some(
      (event) => event.hasFailed && event.path === path && event.at > outside,
    );

    if (flat(json(lies)) !== flat(doc) && !isBlind) {
      return 'saved, the contracts on the disk are others';
    }

    note(isCameBack ? 'saved, X came back' : 'saved');

    return null;
  };

  const wasRefused = (ours: Event[], { doc, wrote }: Refusal) => {
    // The write was refused over contracts of another schema or of a newer format, and "Undo" brought the window back
    // to what it had written: it says "saved" and has written no contracts since
    const look = json<Doc & { formatVersion: number }>(
      ours.findLast((event) => event.op === 'readBytes' && event.at > wrote)?.after,
    );
    const isRefused = look?.schemaId === SCHEMA_Z.id || look?.formatVersion === 99;
    const written = ours.findLast((event) => event.op === 'writeText')?.after;

    return isRefused && flat(json(written)) === flat(doc);
  };

  const lastWrite = (ours: Event[]) => ours.findLast((event) => event.op === 'writeText')?.at ?? 0;

  /** Put right after the window wrote the file, in the same action. */
  const isRacedPut = (put: Event | undefined, wrote: number) => {
    if (put?.who !== 'outside' || wrote <= 0 || put.at <= wrote) {
      return false;
    }

    return !starts.some((at) => at >= wrote && at < put.at);
  };

  const isPutAfter = (put: Event | undefined, { back, ours }: { back: number; ours: Event[] }) =>
    (put?.at ?? 0) >= Math.max(back, last(ours)?.at ?? 0);

  const judgeOthers = ({ doc, put }: Beside, { path, back }: Others): string | null => {
    const ours = meddler.now.events.filter(
      (event) => event.who === 'window' && event.path === path && !event.hasFailed,
    );
    const wrote = lastWrite(ours);

    if (isRacedPut(put, wrote) || isPutAfter(put, { back, ours })) {
      return null;
    }

    if (!wasRefused(ours, { doc, wrote })) {
      return 'saved, the contracts of the window are not beside X';
    }

    note(REFUSED);

    return null;
  };

  /** The window wrote the file last, or X came back after all the other program did. */
  const judgeOwnLast = (beside: Beside, { path, outside, back, unseen }: Seen): string | null => {
    const isCameBack = back > outside;
    const isOwnLast = changes(path)?.who === 'window' || (isCameBack && !unseen(path));

    if (beside.doc === null || !isOwnLast) {
      return null;
    }

    return judgeWritten(beside, { path, outside, isCameBack });
  };

  const judgeContracts = (beside: Beside, seen: Seen): string | null => {
    const { doc, put } = beside;
    const { files, sheetFile, path, back } = seen;

    if (isLeftAsIs(beside)) {
      return null;
    }

    const isOfBare = bare.now !== null && put?.who === 'outside';
    const laid = doc !== null && isOfBare ? judgeLaid(beside, sheetFile) : 'go on';

    if (laid !== 'go on') {
      return laid;
    }

    const wrong = judgeOwnLast(beside, seen);

    if (wrong !== null) {
      return wrong;
    }

    // "saved" means the contracts of the window lie beside X, unless another program put a file there after all the
    // window did with it, or right after its write, in the gap before the write of project.json
    if (doc === null) {
      return null;
    }

    if (flat(json(files.get(path))) !== flat(doc)) {
      return judgeOthers(beside, { path, back });
    }

    note('saved, the contracts lie beside X');

    return null;
  };

  /** Rule (a): the window says "saved". */
  const judgeSaved = async (doc: ReturnType<typeof docOf>): Promise<string | null> => {
    const outside = meddler.now.events.findLast((event) => event.who === 'outside')?.at ?? 0;
    const entry = (await room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);

    if (entry === undefined) {
      await rememberLeft(doc);

      return judgeGivenUp(outside);
    }

    return judgeEntry(doc, { outside, entry });
  };

  /** Put there between the last look at the file and the write of project.json, or that look failed: unseen. */
  const isUnseenAt = (path: string, back: number) => {
    const look = meddler.now.events.findLast(
      (event) => event.path === path && event.op !== 'exists' && event.at < back,
    );

    return look !== undefined && (look.who === 'outside' || look.hasFailed);
  };

  const isOwnSheet = (sheetFile: string) =>
    !theirSheet.isSet && changes(sheetFile)?.who === 'window';

  const judgeEntry = async (
    doc: ReturnType<typeof docOf>,
    { outside, entry }: { outside: number; entry: RawEntry },
  ): Promise<string | null> => {
    const [sheetFile, windowContractsPath] = [
      room.path(entry.file),
      room.path(contractsFileOf(entry.file)),
    ];
    const back = last(returns())?.at ?? 0;
    const files = await meddler.now.files();
    const sheet = json<Sheet>(files.get(sheetFile));
    const unseen = (path: string) => isUnseenAt(path, back);

    const isBackBare = back > outside && sheet?.id !== SCHEMA_X.id;

    if (isBackBare && !unseen(sheetFile)) {
      return 'saved, X came back without its schema';
    }

    if (isOwnSheet(sheetFile) && isOtherSheet(sheet)) {
      return 'saved, the sheet on the disk is another';
    }

    const lies = files.get(windowContractsPath);
    const put = changes(windowContractsPath);
    const path = windowContractsPath;

    return judgeContracts({ doc, lies, put }, { files, sheetFile, path, outside, back, unseen });
  };

  /**
   * The loaded pair was a half already: another program turned one file. Both ends change sides together all the same,
   * so a half of a reversal of this window looks like a whole pair.
   */
  const halfLoaded = { isSet: false };
  const isHalf = (sheet: Sheet, doc: Doc) =>
    (sheet.edges[0]!.from.node !== 'n_1') !== (doc.edges.e_1?.[0]?.responsibility.from !== 'A');
  /** Another program has had the last word on one of the two files. */
  const isTheirs = (sheetFile: string, contractsPath: string) => {
    const isSheetTheirs = theirSheet.isSet || changes(sheetFile)?.who === 'outside';

    return isSheetTheirs || changes(contractsPath)?.who === 'outside';
  };

  /** Rule (b): after "Don't save" the disk has no half of a reversal that this window wrote. */
  const judgeLeft = async (): Promise<string | null> => {
    const file = windowFile();
    const [sheetFile, windowContractsPath] = [room.path(file), room.path(contractsFileOf(file))];

    if (isTheirs(sheetFile, windowContractsPath)) {
      return null;
    }

    const files = await meddler.now.files();
    const [sheet, doc] = [
      json<Sheet>(files.get(sheetFile)),
      json<Doc>(files.get(windowContractsPath)),
    ];

    if (sheet === null || doc === null) {
      return null;
    }

    if (halfLoaded.isSet && isHalf(sheet, doc)) {
      note('let: the pair was a half when it was loaded');

      return null;
    }

    note('left with a whole pair');

    return isHalf(sheet, doc) === halfLoaded.isSet
      ? null
      : 'left, and a half of the reversal is on the disk';
  };

  return { ...scope, judgeSaved, halfLoaded, isHalf, judgeLeft };
}

export type EndRulesPart = ReturnType<typeof createEndRules>;
