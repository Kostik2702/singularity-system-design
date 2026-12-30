// @vitest-environment node
// SSD-931 (tester), S-4, S-5, S-7 and G-3, G-4 as a table: what lies at the path of the contracts, what became of the
// edit, the autosave, and how X came back. One rule: contracts without edits look at the file before they write, so
// nothing of another program goes without a copy; edited ones are written as before, and a copy is not made of them.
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
 * `once`: the file lies there before the action; the others: X came back, then it is taken out again and the file is laid.
 * Then the person moves a node, edits nothing more, or X has no sheet either and the bar offers to save it.
 */
const LOSSES = ['once', 'twice, a node moved', 'twice', 'twice, no sheet'] as const;

interface Row {
  lie: string;
  edit: (typeof EDITS)[number];
  autosave: boolean;
  loss: (typeof LOSSES)[number];
}
const rows = LOSSES.flatMap((loss) =>
  EDITS.flatMap((edit) =>
    [false, true].flatMap((autosave) =>
      Object.keys(LIES).map((lie): Row => ({ lie, edit, autosave, loss })),
    ),
  ),
);

async function play({ lie, edit, autosave, loss }: Row) {
  vi.useFakeTimers();
  const stage: Stage = await three({ autosave });
  const notices = told(stage);
  const title = edit === 'kept' || edit === 'undone and redone' ? 't1' : 'loaded';
  const content = LIES[lie]!(
    (await stage.world.get(CONTRACTS_PATH_X)).replace('"loaded"', `"${title}"`),
  );

  await stage.dropEntry();
  await lay(stage, loss === 'once' ? content : null);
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

  const before = stage.status();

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

  const from = stage.storage.log.length;

  if (isLostBarShown(stage.session.getSnapshot(), autosave)) {
    stage.session.saveLost();
  } else if (!autosave) {
    void stage.save();
  }

  await vi.advanceTimersByTimeAsync(3000);
  const there = (await stage.world.has(CONTRACTS_PATH_X))
    ? await stage.world.get(CONTRACTS_PATH_X)
    : null;
  const file = await stage.world.fileOf(SCHEMA_X.id);
  const own = contractsFileOf(file ?? SCHEMA_X.file);
  const result = {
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
  // nothing goes round: once it is saved, no call more
  const calm = stage.storage.log.length;

  await vi.advanceTimersByTimeAsync(3000);

  if (result.status === 'saved') {
    await stage.save();
    expect(stage.calls(calm)).toEqual([]);
  }

  return { result, title };
}

/** By G-3, G-4 and FR-2; where a file of another schema lies and X has no sheet, X gets a new name (SSD-798). */
function due({ lie, edit, loss }: Row, title: string) {
  const plain = {
    before: 'dirty',
    file: SCHEMA_X.file,
    disk: title,
    lies: lie === 'the same',
    copies: [] as string[],
    status: 'saved',
    error: null as string | null,
    notices: [] as string[],
    writes: 1,
  };
  const edited = edit === 'kept' || edit === 'undone and redone';
  const newer = lie === 'a newer version';
  const noX = ![
    'nothing',
    'the same',
    'other contracts of X',
    'contracts of X without one contract',
    'a newer version',
  ].includes(lie);

  if (loss === 'twice, no sheet') {
    if (noX) {
      return { ...plain, file: 'schemas/x-2.json', lies: true };
    }

    // the edited contracts go first, are refused, and the sheet after them is not reached
    if (newer && edited) {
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

  if (edited) {
    return plain;
  }

  if (lie === 'nothing') {
    return plain;
  }

  // with no record in project.json the write of the contracts is what brings it back, the same bytes too (SSD-798)
  if (lie === 'the same') {
    return { ...plain, writes: loss === 'twice' ? 1 : 0 };
  }

  if (lie === 'contracts of Z' || newer) {
    return {
      ...plain,
      file: loss === 'twice' ? null : SCHEMA_X.file,
      disk: newer ? 'theirs' : null,
      lies: true,
      status: 'error',
      error: newer ? 'newer_version' : 'schema_mismatch',
      writes: 0,
    };
  }

  return { ...plain, copies: ['what lay there'], notices: ['contractsAside'] };
}

describe.each(LOSSES)('X is lost %s', (loss) => {
  it.each(rows.filter((row) => row.loss === loss))(
    '$lie at the path, the edit is $edit, autosave $autosave',
    async (row) => {
      const { result, title } = await play(row);

      if (process.env.ACC_PRINT) {
        console.log(
          `ROW ${loss} | ${row.edit} | ${row.autosave} | ${row.lie} => ${JSON.stringify(result)}`,
        );
      }

      expect(result).toEqual(due(row, title));
    },
  );
});
