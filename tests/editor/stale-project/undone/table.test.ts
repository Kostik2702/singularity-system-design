// @vitest-environment node
// What lies at the path of the contracts, what became of the edit, the autosave and how X came back. Contracts without
// edits look at the file before they write; edited ones are written with no copy.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { contractsFileOf } from '@/storage/projects';
import {
  ACTIONS,
  LIES,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  copied,
  lay,
  redo,
  three,
  told,
  undo,
} from './undone';
import type { Stage } from './undone';

afterEach(() => vi.useRealTimers());

const EDITS = ['kept', 'undone', 'undone and redone', 'undone, redone, undone'] as const;
/**
 * `once`: the file lies there before the action. The others: X came back and is lost again; then a node is moved,
 * nothing more is edited, or X has no sheet and the bar offers to save it.
 */
const LOSSES = ['once', 'twice, a node moved', 'twice', 'twice, no sheet'] as const;

interface Row {
  lie: string;
  edit: (typeof EDITS)[number];
  isAutosaveOn: boolean;
  loss: (typeof LOSSES)[number];
}

const rows = LOSSES.flatMap((loss) =>
  EDITS.flatMap((edit) =>
    [false, true].flatMap((isAutosaveOn) =>
      Object.keys(LIES).map((lie): Row => ({ lie, edit, isAutosaveOn, loss })),
    ),
  ),
);

/** The title the contracts of X have after the edits of the row. */
function titleAfter(edit: Row['edit']) {
  return edit === 'kept' || edit === 'undone and redone' ? 't1' : 'loaded';
}

/** The edit, the rename that brings the record back, and what the person does with the edit after it. */
async function editAndReturn(stage: Stage, edit: Row['edit']) {
  stage.retitle('t1');
  await ACTIONS['renames X']!(stage);

  if (edit !== 'kept') {
    undo(stage);
  }

  if (edit.includes('redone')) {
    redo(stage);
  }

  if (edit === 'undone, redone, undone') {
    undo(stage);
  }
}

/** Where X came back first, it is taken out again and the file is laid; then what the row says of the person. */
async function loseAgain(stage: Stage, { loss }: Row, content: string | null) {
  if (loss !== 'once') {
    await stage.dropEntry();
    await lay(stage, content);
  }

  if (loss === 'twice, no sheet') {
    await stage.world.remove(SCHEMA_X.file);
    await ACTIONS['renames Z']!(stage);
  }

  if (loss === 'twice, a node moved') {
    stage.move(40);
  }
}

/** The bar saves what is lost; without it the person saves, unless the autosave does. */
function startSave(stage: Stage, isAutosaveOn: boolean) {
  if (isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn })) {
    stage.session.saveLost();
  } else if (!isAutosaveOn) {
    void stage.save();
  }
}

interface Saved {
  before: string;
  content: string | null;
  notices: string[];
  /** The length of the log when the save began. */
  from: number;
}

async function resultOf(stage: Stage, { before, content, notices, from }: Saved) {
  const isThere = await stage.world.has(CONTRACTS_PATH_X);
  const there = isThere ? await stage.world.get(CONTRACTS_PATH_X) : null;
  const file = await stage.world.fileOf(SCHEMA_X.id);
  const own = contractsFileOf(file ?? SCHEMA_X.file);

  return {
    before,
    /** The file of X, if project.json names one, and its contracts; and what became of the text that was laid. */
    file: file ?? null,
    disk: await stage.titleOnDisk(own).catch(() => 'no contracts'),
    lies: there === content,
    copies: (await copied(stage)).map((copy) => (copy === content ? 'what lay there' : 'another')),
    status: stage.status(),
    error: stage.error()?.code ?? null,
    notices: notices.map((notice) => notice.replace(/^(contractsAside) .*\.bak\.json$/, '$1')),
    writes: stage.calls(from).filter((call) => call === `writeText ${own}`).length,
  };
}

async function play(row: Row) {
  const { lie, edit, isAutosaveOn, loss } = row;

  vi.useFakeTimers();
  const stage: Stage = await three({ autosave: isAutosaveOn });
  const notices = told(stage);
  const title = titleAfter(edit);
  const content = LIES[lie]!(
    (await stage.world.get(CONTRACTS_PATH_X)).replace('"loaded"', `"${title}"`),
  );

  await stage.dropEntry();
  await lay(stage, loss === 'once' ? content : null);
  await editAndReturn(stage, edit);
  const before = stage.status();

  await loseAgain(stage, row, content);
  const from = stage.storage.log.length;

  startSave(stage, isAutosaveOn);
  await vi.advanceTimersByTimeAsync(3000);
  const result = await resultOf(stage, { before, content, notices, from });
  // Nothing goes round: once it is saved, no call more
  const calm = stage.storage.log.length;

  await vi.advanceTimersByTimeAsync(3000);

  if (result.status === 'saved') {
    await stage.save();
    expect(stage.calls(calm)).toEqual([]);
  }

  return { result, title };
}

/** The lies that leave the path to X: nothing there, or contracts of X. */
const OF_X = [
  'nothing',
  'the same',
  'other contracts of X',
  'contracts of X without one contract',
  'a newer version',
];

function savedPlain({ lie }: Row, title: string) {
  return {
    before: 'dirty',
    file: SCHEMA_X.file as string | null,
    disk: title as string | null,
    lies: lie === 'the same',
    copies: [] as string[],
    status: 'saved',
    error: null as string | null,
    notices: [] as string[],
    writes: 1,
  };
}

/** Contracts that were not edited look at the file first. */
function dueUntouched(row: Row, title: string) {
  const { lie, loss } = row;
  const plain = savedPlain(row, title);
  const isNewer = lie === 'a newer version';

  if (lie === 'nothing') {
    return plain;
  }

  // With no record in project.json the write of the contracts is what brings it back, the same bytes too
  if (lie === 'the same') {
    return { ...plain, writes: loss === 'twice' ? 1 : 0 };
  }

  if (lie === 'contracts of Z' || isNewer) {
    return {
      ...plain,
      file: loss === 'twice' ? null : SCHEMA_X.file,
      disk: isNewer ? 'theirs' : null,
      lies: true,
      status: 'error',
      error: isNewer ? 'newer_version' : 'schema_mismatch',
      writes: 0,
    };
  }

  return { ...plain, copies: ['what lay there'], notices: ['contractsAside'] };
}

/** Where a file of another schema lies and X has no sheet, X gets a new name. */
function due(row: Row, title: string) {
  const { lie, edit, loss } = row;
  const plain = savedPlain(row, title);
  const isEdited = edit === 'kept' || edit === 'undone and redone';

  if (loss === 'twice, no sheet') {
    if (!OF_X.includes(lie)) {
      return { ...plain, file: 'schemas/x-2.json', lies: true };
    }

    // The edited contracts go first, are refused, and the sheet after them is not reached
    if (lie === 'a newer version' && isEdited) {
      return {
        ...plain,
        file: null,
        disk: 'theirs',
        lies: true,
        status: 'error',
        error: 'newer_version',
        writes: 0,
      };
    }
  }

  return isEdited ? plain : dueUntouched(row, title);
}

describe.each(LOSSES)('X is lost %s', (loss) => {
  it.each(rows.filter((row) => row.loss === loss))(
    '$lie at the path, the edit is $edit, autosave $isAutosaveOn',
    async (row) => {
      const { result, title } = await play(row);

      if (process.env.ACC_PRINT) {
        console.log(
          `ROW ${loss} | ${row.edit} | ${row.isAutosaveOn} | ${row.lie} => ${JSON.stringify(result)}`,
        );
      }

      expect(result).toEqual(due(row, title));
    },
  );
});
