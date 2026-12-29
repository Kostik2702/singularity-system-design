// @vitest-environment node
// SSD-931 (tester), S-4, S-5, S-7 and G-3, G-4 as a table: what lies at the path of the contracts, what became of the
// edit, the autosave, and how X came back. One rule: contracts without edits look at the file before they write, so
// nothing of another program goes without a copy; edited ones are written as before, and a copy is not made of them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { barStands } from '../../../src/features/editor/screen/project-session';
import { contractsFileOf } from '../../../src/storage/projects';
import { ACTIONS, LIES, X, XC, copied, lay, redo, three, told, undo } from './undone';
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
  const s: Stage = await three({ autosave });
  const notices = told(s);
  const title = edit === 'kept' || edit === 'undone and redone' ? 't1' : 'loaded';
  const content = LIES[lie]!((await s.w.get(XC)).replace('"loaded"', `"${title}"`));

  await s.dropEntry();
  await lay(s, loss === 'once' ? content : null);
  s.retitle('t1');
  await ACTIONS['renames X']!(s);

  if (edit !== 'kept') {
    undo(s);
  }

  if (edit.includes('redone')) {
    redo(s);
  }

  if (edit === 'undone, redone, undone') {
    undo(s);
  }

  const before = s.status();

  if (loss !== 'once') {
    await s.dropEntry();
    await lay(s, content);
  }

  if (loss === 'twice, no sheet') {
    await s.w.remove(X.file);
    await ACTIONS['renames Z']!(s);
  }

  if (loss === 'twice, a node moved') {
    s.move(40);
  }

  const from = s.st.log.length;

  if (barStands(s.session.getSnapshot(), autosave)) {
    s.session.saveLost();
  } else if (!autosave) {
    void s.save();
  }

  await vi.advanceTimersByTimeAsync(3000);
  const there = (await s.w.has(XC)) ? await s.w.get(XC) : null;
  const file = await s.w.fileOf(X.id);
  const own = contractsFileOf(file ?? X.file);
  const result = {
    before,
    /** The file of X, if project.json names one, and its contracts; and what became of the text that was laid. */
    file: file ?? null,
    disk: await s.titleOnDisk(own).catch(() => 'no contracts'),
    lies: there === content,
    copies: (await copied(s)).map((c) => (c === content ? 'what lay there' : 'another')),
    status: s.status(),
    error: s.error()?.code ?? null,
    notices: notices.map((n) => n.replace(/^(contractsAside) .*\.bak\.json$/, '$1')),
    writes: s.calls(from).filter((c) => c === `writeText ${own}`).length,
  };
  // nothing goes round: once it is saved, no call more
  const calm = s.st.log.length;

  await vi.advanceTimersByTimeAsync(3000);

  if (result.status === 'saved') {
    await s.save();
    expect(s.calls(calm)).toEqual([]);
  }

  return { result, title };
}

/** By G-3, G-4 and FR-2; where a file of another schema lies and X has no sheet, X gets a new name (SSD-798). */
function due({ lie, edit, loss }: Row, title: string) {
  const plain = {
    before: 'dirty',
    file: X.file,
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
      file: loss === 'twice' ? null : X.file,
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
