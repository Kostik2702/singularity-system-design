// @vitest-environment node
// X was taken out with nothing edited, and another program lays any mixture at its place before the save is asked.
// If the sheet of X lies there it stays to the byte; else X is written, and what it is written over is copied: foreign
// contracts, and a sheet that does not tell whose it is.
import { describe, expect, it } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { contractsFileOf, loadContracts, loadSchema } from '@/storage/projects';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  ok,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, createStage } from '@tests/editor/stale-project/stage';
import type { Stage } from '@tests/editor/stale-project/stage';
import { isContractsCopy, isSheetCopy } from '@tests/editor/stale-project/sheet-copies';

const SHEETS = ['no sheet', 'the same sheet', 'another sheet', 'a damaged sheet'] as const;
const CONTRACTS = [
  'no contracts',
  'the same contracts',
  'other contracts',
  'contracts of a newer version',
  'contracts of a schema that is gone',
  'contracts of Z',
  'unreadable contracts',
] as const;
const RECORDS = ['entry', 'no entry', 'no project.json'] as const;
const REFUSED = ['nothing', 'the sheet', 'the contracts', 'the record'] as const;
const EDITS = ['none', 'the sheet, undone', 'the contracts, undone'] as const;

interface Row {
  sheet: (typeof SHEETS)[number];
  contracts: (typeof CONTRACTS)[number];
  record: (typeof RECORDS)[number];
  refused: (typeof REFUSED)[number];
  edit: (typeof EDITS)[number];
  isLoaded: boolean;
  how: 'button' | 'Ctrl+S';
}

const DAMAGED = '<<<<<<< HEAD\n{"id": "sch_x"\n=======\n';
/** More calls than any save makes. A circle in memory never lets a timer run, so it has to be broken from inside. */
const MOST = 400;

/** The value whatever the order of its keys. */
function flat(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1)),
        )
      : item,
  );
}

function parsed(content: string | undefined): { id?: string } | null {
  try {
    return JSON.parse(content ?? '') as never;
  } catch {
    return null;
  }
}

function parsedContracts(content: string | undefined): string | undefined {
  return (parsed(content) as { schemaId?: string } | null)?.schemaId;
}

interface Own {
  sheet: string;
  contracts: string;
}

interface Laid {
  file: string;
  content: string | null;
}

interface Disk {
  before: Record<string, string>;
  after: Record<string, string>;
}

interface Pressed extends Disk {
  stage: Stage;
  row: Row;
  own: Own;
  calls: number;
  used: number;
}

interface Lies {
  isLying: boolean;
  isForeignThere: boolean;
}

interface Beside {
  file: string;
  isWriteBarred: boolean;
}

interface Judged {
  wrong: string[];
  isRefusal: boolean;
}

function turn() {
  return new Promise<void>((done) => setImmediate(done));
}

async function quiet(stage: Stage) {
  for (let calm = 0; calm < 8;) {
    const { length } = stage.storage.log;

    await turn();
    const isStill = stage.storage.log.length === length;

    calm = isStill && stage.status() !== 'saving' ? calm + 1 : 0;
  }
}

function limit(stage: Stage) {
  const { log } = stage.storage;
  const from = log.length;
  const push = log.push.bind(log);

  log.push = (...calls) => {
    if (log.length - from > MOST) {
      throw new Error('the calls do not end');
    }

    return push(...calls);
  };

  return () => log.length - from;
}

const SETTINGS = { autosave: false };

function pressOf(stage: Stage, row: Row) {
  return async () => {
    const isOffered = isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: false });

    if (row.how === 'button' && isOffered) {
      stage.session.saveLost();
    } else {
      void stage.save();
    }

    await quiet(stage);
  };
}

async function lay(stage: Stage, { file, content }: Laid) {
  if (content !== null) {
    await stage.world.put(file, content);

    return;
  }

  const isThere = await stage.world.has(file);

  if (isThere) {
    await stage.world.remove(file);
  }
}

/** X is open and its two files are erased with its entry: the window has learned it and offers the button. */
async function loseX(row: Row) {
  const stage = await createStage(SETTINGS);
  const { world } = stage;

  if (row.isLoaded) {
    await stage.open().contracts.enter();
  }

  const own: Own = {
    sheet: await world.get(SCHEMA_X.file),
    contracts: await world.get(CONTRACTS_PATH_X),
  };
  const entry = (await world.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id)!;

  await stage.dropEntry();
  await lay(stage, { file: SCHEMA_X.file, content: null });
  await lay(stage, { file: CONTRACTS_PATH_X, content: null });
  const renamed = await stage.session.rename(SCHEMA_Z.id, 'zed');

  expect(renamed.ok).toBe(true);
  const isOffered = isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: false });

  expect(isOffered).toBe(true);
  const used = limit(stage);

  return { stage, own, entry, used, press: pressOf(stage, row) };
}

type Lost = Awaited<ReturnType<typeof loseX>>;

async function pressRefused({ stage, press }: Lost, refused: Row['refused']) {
  if (refused === 'nothing') {
    return;
  }

  const file = {
    'the sheet': '/x.json',
    'the contracts': CONTRACTS_PATH_X,
    'the record': 'project.json',
  };

  stage.storage.break('writeText', file[refused]);
  await press();
  stage.storage.mend();
  expect(stage.status()).toBe('error');
}

/** The other program: what lies there now is what the row says and nothing else. */
async function intervene({ stage, own, entry }: Lost, row: Row) {
  const { world } = stage;
  const sheets = {
    'no sheet': null,
    'the same sheet': own.sheet,
    'another sheet': own.sheet.replaceAll('Billing', 'of the disk'),
    'a damaged sheet': DAMAGED,
  };
  const contracts = {
    'no contracts': null,
    'the same contracts': own.contracts,
    'other contracts': own.contracts.replaceAll('/of/', '/disk/'),
    'contracts of a newer version': own.contracts.replace(
      '"formatVersion": 1',
      '"formatVersion": 99',
    ),
    'contracts of a schema that is gone': toJsonText(contractsOf('sch_gone')),
    'contracts of Z': toJsonText(contractsOf(SCHEMA_Z.id, '/another')),
    'unreadable contracts': '<<<<<<< HEAD',
  };

  await lay(stage, { file: SCHEMA_X.file, content: sheets[row.sheet] });
  await lay(stage, { file: CONTRACTS_PATH_X, content: contracts[row.contracts] });
  await stage.dropEntry();

  if (row.record === 'entry') {
    await world.edit((all) => [entry, ...all]);
  }

  if (row.record === 'no project.json') {
    await world.remove('project.json');
  }
}

function editAndUndo(stage: Stage, edit: Row['edit']) {
  if (edit === 'the sheet, undone') {
    stage.move(500);
  }

  if (edit === 'the contracts, undone') {
    stage.retitle('undone');
  }

  if (edit !== 'none') {
    stage.editor().undo();
  }
}

function wrongOfRun({ before, after, calls, used }: Pressed): string[] {
  const wrong: string[] = [];

  if (calls > 60) {
    wrong.push(`${calls} calls`);
  }

  if (used !== calls) {
    wrong.push('the calls go on');
  }

  for (const name of [SCHEMA_Z.file, contractsFileOf(SCHEMA_Z.file)]) {
    wrong.push(...changes({ before, after }, { name, what: name }));
  }

  return wrong;
}

function changes(
  { before, after }: Disk,
  { name, what }: { name: string; what: string },
): string[] {
  return after[name] === before[name] ? [] : [`${what} changed`];
}

/** A name is free only while nothing of another lies under it; an entry, or no project.json at all, holds the name. */
function fileOfSave(row: Row, { isLying, isForeignThere }: Lies): string {
  const isTaken = row.sheet === 'a damaged sheet' || isForeignThere;
  const isMoved = !isLying && row.record === 'no entry' && isTaken;

  return isMoved ? 'schemas/x-2.json' : SCHEMA_X.file;
}

function placeOf({ stage, row, before, after }: Pressed) {
  const isLying = parsed(before[SCHEMA_X.file])?.id === SCHEMA_X.id;
  const isHeld = before[CONTRACTS_PATH_X] !== undefined;
  const isAlien = parsedContracts(before[CONTRACTS_PATH_X]) !== SCHEMA_X.id;
  const file = fileOfSave(row, { isLying, isForeignThere: isHeld && isAlien });
  const beside = contractsFileOf(file);
  const copies = Object.keys(after).filter((name) => isContractsCopy(name));
  const isThere = before[beside] !== undefined;
  const { notice } = stage.session.getSnapshot();
  const isNewer = row.contracts === 'contracts of a newer version';
  const isBeside = isLying && isThere;
  // Contracts beside the sheet of X that this window cannot take for those of X: its own older ones may go there, or
  // the save may be refused; what lay there must not be lost
  const isDoubtful = isBeside && (isAlien || isNewer);
  // The sheet was written by the first press, so the contracts are those of the window
  const isFollowing = isBeside && row.refused === 'the contracts';

  return { isLying, isThere, isDoubtful, isFollowing, file, beside, copies, notice };
}

type Place = ReturnType<typeof placeOf>;

function isLaidLost({ before, after }: Disk, row: Row, copies: string[]): boolean {
  const isUntouched = after[CONTRACTS_PATH_X] === before[CONTRACTS_PATH_X];

  if (!row.isLoaded) {
    return !isUntouched;
  }

  const isEqual = row.contracts === 'the same contracts' && copies.length === 0;
  const isCopied = copies.some((content) => after[content] === before[CONTRACTS_PATH_X]);

  return !isUntouched && !isEqual && !isCopied;
}

function judgeKept({ stage, row, before, after }: Pressed, place: Place): Judged {
  const { copies, notice, isDoubtful } = place;
  const wrong = changes({ before, after }, { name: SCHEMA_X.file, what: 'the sheet that lay' });

  if (isLaidLost({ before, after }, row, copies)) {
    wrong.push('the contracts that lay are lost');
  }

  if (copies.length > 1) {
    wrong.push(`${copies.length} copies`);
  }

  if (copies.length === 1 && notice?.kind !== 'contractsAside') {
    wrong.push('the copy is not told');
  }

  return { wrong, isRefusal: isDoubtful && stage.status() === 'error' };
}

function judgeUntouched({ before, after }: Pressed, { isThere, copies }: Place): Judged {
  const wrong = changes({ before, after }, { name: SCHEMA_X.file, what: 'the sheet that lay' });

  if (isThere) {
    const what = 'the contracts that lay';

    wrong.push(...changes({ before, after }, { name: CONTRACTS_PATH_X, what }));
  }

  if (copies.length > 0) {
    wrong.push('a copy was made');
  }

  return { wrong, isRefusal: false };
}

function wrongCopies({ before, after }: Disk, place: Place, isReplaced: boolean): string[] {
  const { copies, beside, notice } = place;
  const wrong: string[] = [];

  if (copies.length !== (isReplaced ? 1 : 0)) {
    wrong.push(`${copies.length} copies`);
  }

  if (!isReplaced) {
    return wrong;
  }

  if (after[copies[0]!] !== before[beside]) {
    wrong.push('the copy is not what lay there');
  }

  if (notice?.kind !== 'contractsAside') {
    wrong.push('the copy is not told');
  }

  return wrong;
}

/** The contracts at the path of X stay, when the window may not write there. */
function wrongBeside(disk: Disk, { file, isWriteBarred }: Beside): string[] {
  const wrong: string[] = [];

  if (isWriteBarred) {
    const what = 'the contracts beside';

    wrong.push(...changes(disk, { name: CONTRACTS_PATH_X, what }));
  }

  if (file !== SCHEMA_X.file) {
    const what = 'the contracts beside the damaged file';

    wrong.push(...changes(disk, { name: CONTRACTS_PATH_X, what }));
  }

  return wrong;
}

/** The sheet of X written over the damaged one: that one lies in the only copy, and its bar is there. */
function wrongSheetCopy({ stage, row, after }: Pressed, file: string): string[] {
  const copies = Object.keys(after).filter((name) => isSheetCopy(name));
  const { sheetAside } = stage.session.getSnapshot();
  const path = sheetAside?.path ?? null;
  const isOver = row.sheet === 'a damaged sheet' && file === SCHEMA_X.file;
  const wanted = isOver ? [DAMAGED] : [];
  const wrong: string[] = [];

  if (JSON.stringify(copies.map((name) => after[name])) !== JSON.stringify(wanted)) {
    wrong.push(`${copies.length} copies of the sheet`);
  }

  if (path !== (isOver ? stage.world.path(copies[0] ?? 'no copy') : null)) {
    wrong.push(`the bar of the sheet says ${path}`);
  }

  return wrong;
}

function wrongSheet(pressed: Pressed, file: string): string[] {
  const { stage, after } = pressed;
  const wrong: string[] = [];

  if (flat(parsed(after[file])) !== flat(stage.editor().schema)) {
    wrong.push('the sheet is not of the window');
  }

  if (file !== SCHEMA_X.file) {
    wrong.push(...changes(pressed, { name: SCHEMA_X.file, what: 'the damaged file' }));
  }

  return wrong;
}

function judgeWritten(pressed: Pressed, place: Place): Judged {
  const { row } = pressed;
  const { file, isThere } = place;
  const wrong = wrongSheet(pressed, file);

  const isForeign =
    row.contracts === 'contracts of a newer version' || row.contracts === 'contracts of Z';
  const isRefusal = row.isLoaded && isThere && isForeign;
  const isSame = row.contracts === 'the same contracts';
  const isWriteBarred = !row.isLoaded || isRefusal || isSame;

  wrong.push(...wrongBeside(pressed, { file, isWriteBarred }));
  const isOtherThere = row.isLoaded && isThere;
  const isReplaced = isOtherThere && !isRefusal && !isSame;

  wrong.push(...wrongCopies(pressed, place, isReplaced));

  return { wrong, isRefusal };
}

function judge(pressed: Pressed, place: Place): Judged {
  if (!place.isLying) {
    return judgeWritten(pressed, place);
  }

  return place.isDoubtful || place.isFollowing
    ? judgeKept(pressed, place)
    : judgeUntouched(pressed, place);
}

/** The contracts beside the sheet are those of the window, and none appear from nowhere. */
function wrongContracts(
  { row, own, after }: Pick<Pressed, 'row' | 'own' | 'after'>,
  { isThere, isLying, beside }: Place,
  isRefusal: boolean,
): string[] {
  const wrong: string[] = [];
  const isKeptThere = isThere && (isLying || isRefusal);

  if (row.isLoaded && !isKeptThere) {
    if (flat(parsed(after[beside])) !== flat(parsed(own.contracts))) {
      wrong.push('the contracts are not of the window');
    }
  }

  if (!row.isLoaded && !isThere && after[beside] !== undefined) {
    wrong.push('contracts from nowhere');
  }

  return wrong;
}

function wrongOfWindow({ stage, row, own, after }: Pressed, place: Place, isRefusal: boolean) {
  const { removed, returned } = stage.session.getSnapshot();
  const wrong: string[] = [];

  wrong.push(...wrongContracts({ row, own, after }, place, isRefusal));

  if (stage.status() !== (isRefusal ? 'error' : 'saved')) {
    wrong.push(`the status is ${stage.status()}: ${stage.error()?.code}`);
  }

  if (removed.has(SCHEMA_X.id)) {
    wrong.push('the bar stands');
  }

  if (returned.length > 0) {
    wrong.push('a window comes');
  }

  return wrong;
}

/** Opened again, the project shows what lies there. */
async function wrongOpenedAgain({ stage, row, after }: Pressed, { file, isThere }: Place) {
  const wrong: string[] = [];
  const again = await stage.world.open();
  const shown = await loadSchema(again.storage, again.project, SCHEMA_X.id);

  if (!shown.ok) {
    wrong.push(`X does not open: ${shown.error.code}`);
  } else if (flat(shown.value) !== flat(parsed(after[file]))) {
    wrong.push('X opens as another');
  }

  if (row.isLoaded && !isThere) {
    const target = { adapter: again.storage, project: again.project };
    const loaded = ok(await loadContracts(target, SCHEMA_X.id));

    if (loaded.kind !== 'ours') {
      wrong.push('the contracts do not open');
    }
  }

  return wrong;
}

async function wrongOfProject(pressed: Pressed, place: Place): Promise<string[]> {
  const { world } = pressed.stage;

  if (pressed.after['project.json'] === undefined) {
    return ['no project.json'];
  }

  const wrong: string[] = [];
  const ids = (await world.entries()).map((listedEntry) => listedEntry.id).sort();

  if (ids.join() !== [SCHEMA_X.id, SCHEMA_Z.id].sort().join()) {
    wrong.push(`the entries are ${ids.join()}`);
  }

  const fileOfX = await world.fileOf(SCHEMA_X.id);

  if (fileOfX !== place.file) {
    wrong.push(`X is at ${await world.fileOf(SCHEMA_X.id)}`);
  }

  return [...wrong, ...(await wrongOpenedAgain(pressed, place))];
}

/** Plays the row; the answers say what is wrong by the rule, none when nothing is. */
async function play(row: Row): Promise<string[]> {
  const lost = await loseX(row);
  const { stage, own, used, press } = lost;

  await pressRefused(lost, row.refused);
  await intervene(lost, row);
  editAndUndo(stage, row.edit);
  const before = await stage.world.snap();

  await press();
  const calls = used();

  await new Promise((done) => setTimeout(done, 5));
  await quiet(stage);
  const after = await stage.world.snap();
  const pressed: Pressed = { stage, row, own, before, after, calls, used: used() };
  const wrongRun = wrongOfRun(pressed);
  const place = placeOf(pressed);
  const judged = judge(pressed, place);
  const wrongWindow = wrongOfWindow(pressed, place, judged.isRefusal);
  const wrongCopy = wrongSheetCopy(pressed, place.file);
  const wrong = [...wrongRun, ...judged.wrong, ...wrongWindow, ...wrongCopy];

  // The error stands, and neither the sheet nor the entry is what was refused before: the next save goes on from there
  if (judged.isRefusal && row.refused === 'the contracts') {
    return wrong;
  }

  return [...wrong, ...(await wrongOfProject(pressed, place))];
}

/** The sheet and the entry were written by then: X taken away or damaged after that is another loss. */
function isPlayed({ sheet, refused, edit, isLoaded }: Omit<Row, 'how'>): boolean {
  const isLaterLoss = sheet.startsWith('no') || sheet.startsWith('a ');

  if (refused === 'the contracts' && isLaterLoss) {
    return false;
  }

  return isLoaded || (refused !== 'the contracts' && edit !== 'the contracts, undone');
}

function rowsOf(refused: Row['refused'], edit: Row['edit']): Row[] {
  const cases = SHEETS.flatMap((sheet) =>
    CONTRACTS.flatMap((contracts) =>
      RECORDS.flatMap((record) =>
        [true, false].map((isLoaded) => ({ sheet, contracts, record, refused, edit, isLoaded })),
      ),
    ),
  );

  // One of the two ways in turn: both are the same save, and `back.test.tsx` presses both
  return cases
    .filter(isPlayed)
    .map((played, index) => ({ ...played, how: index % 2 === 0 ? 'button' : 'Ctrl+S' }));
}

function nameOf(row: Row) {
  return [
    row.sheet,
    row.contracts,
    row.record,
    row.isLoaded ? 'loaded' : 'not loaded',
    row.how,
  ].join(', ');
}

describe('what lies at the place of X when nothing is edited', () => {
  it.each(REFUSED.flatMap((refused) => EDITS.map((edit) => ({ refused, edit }))))(
    'refused before: $refused; edited: $edit',
    { timeout: 120_000 },
    async ({ refused, edit }) => {
      const wrong: string[] = [];

      for (const row of rowsOf(refused, edit)) {
        const why = await play(row);

        if (why.length > 0) {
          wrong.push(`${nameOf(row)}: ${why.join('; ')}`);
        }
      }

      expect(wrong).toEqual([]);
    },
  );
});
