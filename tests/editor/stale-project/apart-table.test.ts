// @vitest-environment node
// SSD-835 (tester), S-38 and S-41 as a table: the open X was taken out, nothing of it is edited, and another program
// lays at its place any mixture of the sheet, the contracts and the entry before «Сохранить схему» or Ctrl+S is pressed,
// the first time or again after a refusal. One rule for all rows (FR-20, G-44, G-53, G-56, G-57): the sheet of X lies
// there - what lies stays to the byte and only what lacks is written; it does not - X is written from the window, and
// other contracts beside it go into a copy that is told. The storage is asked a finite number of times in every row.
import { describe, expect, it } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { contractsFileOf, loadContracts, loadSchema } from '@/storage/projects';
import { X, Z, contractsOf, ok, text } from '@tests/storage/stale-project/support';
import { XC, stage } from './stage';
import type { Stage } from './stage';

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
  loaded: boolean;
  how: 'button' | 'Ctrl+S';
}
const DAMAGED = '<<<<<<< HEAD\n{"id": "sch_x"\n=======\n';
/** More calls than any save makes. A circle in memory never lets a timer run, so it has to be broken from inside. */
const MOST = 400;

/** The value whatever the order of its keys. */
const flat = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
const parsed = (content: string | undefined): { id?: string } | null => {
  try {
    return JSON.parse(content ?? '') as never;
  } catch {
    return null;
  }
};

const parsedContracts = (content: string | undefined): string | undefined =>
  (parsed(content) as { schemaId?: string } | null)?.schemaId;
const turn = () => new Promise<void>((done) => setImmediate(done));
const quiet = async (s: Stage) => {
  for (let calm = 0; calm < 8;) {
    const { length } = s.st.log;

    await turn();
    calm = s.st.log.length === length && s.status() !== 'saving' ? calm + 1 : 0;
  }
};

function limit(s: Stage) {
  const { log } = s.st;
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

/** Plays the row; the answers say what is wrong by the rule, none when nothing is. */
async function play(row: Row): Promise<string[]> {
  const s = await stage({ autosave: false });
  const { w } = s;

  if (row.loaded) {
    await s.open().contracts.enter();
  }

  const own = { sheet: await w.get(X.file), contracts: await w.get(XC) };
  const entry = (await w.entries()).find((e) => e.id === X.id)!;
  const lay = async (file: string, content: string | null) => {
    if (content !== null) {
      await w.put(file, content);
    } else if (await w.has(file)) {
      await w.remove(file);
    }
  };

  await s.dropEntry();
  await lay(X.file, null);
  await lay(XC, null);
  expect((await s.session.rename(Z.id, 'zed')).ok).toBe(true);
  expect(isLostBarShown(s.session.getSnapshot(), false)).toBe(true);
  const used = limit(s);
  const press = async () => {
    if (row.how === 'button' && isLostBarShown(s.session.getSnapshot(), false)) {
      s.session.saveLost();
    } else {
      void s.save();
    }

    await quiet(s);
  };

  if (row.refused !== 'nothing') {
    const file = { 'the sheet': '/x.json', 'the contracts': XC, 'the record': 'project.json' };

    s.st.break('writeText', file[row.refused]);
    await press();
    s.st.mend();
    expect(s.status()).toBe('error');
  }

  // the other program: what lies there now is what the row says and nothing else
  await lay(
    X.file,
    {
      'no sheet': null,
      'the same sheet': own.sheet,
      'another sheet': own.sheet.replaceAll('Billing', 'of the disk'),
      'a damaged sheet': DAMAGED,
    }[row.sheet],
  );
  await lay(
    XC,
    {
      'no contracts': null,
      'the same contracts': own.contracts,
      'other contracts': own.contracts.replaceAll('/of/', '/disk/'),
      'contracts of a newer version': own.contracts.replace(
        '"formatVersion": 1',
        '"formatVersion": 99',
      ),
      'contracts of a schema that is gone': text(contractsOf('sch_gone')),
      'contracts of Z': text(contractsOf(Z.id, '/another')),
      'unreadable contracts': '<<<<<<< HEAD',
    }[row.contracts],
  );
  await s.dropEntry();

  if (row.record === 'entry') {
    await w.edit((all) => [entry, ...all]);
  }

  if (row.record === 'no project.json') {
    await w.remove('project.json');
  }

  if (row.edit === 'the sheet, undone') {
    s.move(500);
  }

  if (row.edit === 'the contracts, undone') {
    s.retitle('undone');
  }

  if (row.edit !== 'none') {
    s.editor().undo();
  }

  const before = await w.snap();

  await press();
  const calls = used();

  await new Promise((done) => setTimeout(done, 5));
  await quiet(s);
  const after = await w.snap();

  const wrong: string[] = [];
  const same = (name: string, what: string) => {
    if (after[name] !== before[name]) {
      wrong.push(`${what} changed`);
    }
  };

  if (calls > 60) {
    wrong.push(`${calls} calls`);
  }

  if (used() !== calls) {
    wrong.push('the calls go on');
  }

  for (const name of [Z.file, contractsFileOf(Z.file)]) {
    same(name, name);
  }

  const lies = parsed(before[X.file])?.id === X.id;
  const there0 = before[XC] !== undefined;
  const alien = parsedContracts(before[XC]) !== X.id;
  // a name is free only while nothing of another lies under it; an entry, or no project.json at all, holds the name
  const taken = row.sheet === 'a damaged sheet' || (there0 && alien);
  const file = !lies && row.record === 'no entry' && taken ? 'schemas/x-2.json' : X.file;
  const beside = contractsFileOf(file);
  const copies = Object.keys(after).filter((name) => name.endsWith('.bak.json'));
  const there = before[beside] !== undefined;
  const { notice, removed, returned } = s.session.getSnapshot();
  // contracts beside the sheet of X that this window cannot take for those of X: its own older ones may go there, or
  // the save may be refused; what lay there must not be lost
  const doubtful = lies && there && (alien || row.contracts === 'contracts of a newer version');
  // the sheet was written by the first press, so the contracts are those of the window (G-56)
  const follow = lies && there && row.refused === 'the contracts';
  let refusal = false;

  if (lies && (doubtful || follow)) {
    same(X.file, 'the sheet that lay');
    const equal = row.contracts === 'the same contracts' && copies.length === 0;
    const kept = after[XC] === before[XC] || equal || copies.some((c) => after[c] === before[XC]);

    if (row.loaded ? !kept : after[XC] !== before[XC]) {
      wrong.push('the contracts that lay are lost');
    }

    if (copies.length > 1) {
      wrong.push(`${copies.length} copies`);
    }

    if (copies.length === 1 && notice?.kind !== 'contractsAside') {
      wrong.push('the copy is not told');
    }

    refusal = doubtful && s.status() === 'error';
  } else if (lies) {
    same(X.file, 'the sheet that lay');

    if (there) {
      same(XC, 'the contracts that lay');
    }

    if (copies.length > 0) {
      wrong.push('a copy was made');
    }
  } else {
    const { schema } = s.editor();

    if (flat(parsed(after[file])) !== flat(schema)) {
      wrong.push('the sheet is not of the window');
    }

    if (file !== X.file) {
      same(X.file, 'the damaged file');
    }

    const newer = row.contracts === 'contracts of a newer version';

    refusal = row.loaded && there && (newer || row.contracts === 'contracts of Z');

    if (!row.loaded || refusal || row.contracts === 'the same contracts') {
      same(XC, 'the contracts beside');
    }

    if (file !== X.file) {
      same(XC, 'the contracts beside the damaged file');
    }

    const replaced = row.loaded && there && !refusal && row.contracts !== 'the same contracts';

    if (copies.length !== (replaced ? 1 : 0)) {
      wrong.push(`${copies.length} copies`);
    }

    if (replaced) {
      if (after[copies[0]!] !== before[beside]) {
        wrong.push('the copy is not what lay there');
      }

      if (notice?.kind !== 'contractsAside') {
        wrong.push('the copy is not told');
      }
    }
  }

  if (row.loaded && !(there && (lies || refusal))) {
    if (flat(parsed(after[beside])) !== flat(parsed(own.contracts))) {
      wrong.push('the contracts are not of the window');
    }
  }

  if (!row.loaded && !there && after[beside] !== undefined) {
    wrong.push('contracts from nowhere');
  }

  if (s.status() !== (refusal ? 'error' : 'saved')) {
    wrong.push(`the status is ${s.status()}: ${s.error()?.code}`);
  }

  if (removed.has(X.id)) {
    wrong.push('the bar stands');
  }

  if (returned.length > 0) {
    wrong.push('a window comes');
  }

  // the error stands, and neither the sheet nor the entry is what was refused before: the next save goes on from there
  if (refusal && row.refused === 'the contracts') {
    return wrong;
  }

  if (after['project.json'] === undefined) {
    return [...wrong, 'no project.json'];
  }

  const ids = (await w.entries()).map((e) => e.id).sort();

  if (ids.join() !== [X.id, Z.id].sort().join()) {
    wrong.push(`the entries are ${ids.join()}`);
  }

  if ((await w.fileOf(X.id)) !== file) {
    wrong.push(`X is at ${await w.fileOf(X.id)}`);
  }

  // opened again, the project shows what lies there
  const again = await w.open();
  const shown = await loadSchema(again.st, again.project, X.id);

  if (!shown.ok) {
    wrong.push(`X does not open: ${shown.error.code}`);
  } else if (flat(shown.value) !== flat(parsed(after[file]))) {
    wrong.push('X opens as another');
  }

  if (row.loaded && !there) {
    if (
      ok(await loadContracts({ adapter: again.st, project: again.project }, X.id)).kind !== 'ours'
    ) {
      wrong.push('the contracts do not open');
    }
  }

  return wrong;
}

const rowsOf = (refused: Row['refused'], edit: Row['edit']): Row[] => {
  const rows: Row[] = [];

  for (const sheet of SHEETS) {
    for (const contracts of CONTRACTS) {
      for (const record of RECORDS) {
        for (const loaded of [true, false]) {
          // the sheet and the entry were written by then: X taken away or damaged after that is another loss
          if (refused === 'the contracts' && (sheet.startsWith('no') || sheet.startsWith('a '))) {
            continue;
          }

          if (!loaded && (refused === 'the contracts' || edit === 'the contracts, undone')) {
            continue;
          }

          // one of the two ways in turn: both are the same save, and `apart-back.test.tsx` presses both
          const how = rows.length % 2 === 0 ? 'button' : 'Ctrl+S';

          rows.push({ sheet, contracts, record, refused, edit, loaded, how });
        }
      }
    }
  }

  return rows;
};

const nameOf = (row: Row) =>
  [row.sheet, row.contracts, row.record, row.loaded ? 'loaded' : 'not loaded', row.how].join(', ');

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
