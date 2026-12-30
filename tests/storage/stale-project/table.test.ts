// @vitest-environment node
// SSD-829 (tester): "the schema file x project.json" for a save, a rename, a write of the contracts and a start over.
// SAVE is the table of the ticket (FR-7, FR-10 ... FR-13), typed in; RENAME is FR-3 and FR-15, CONTRACTS is FR-14. The
// code under test is asked for nothing but its answer; the files are read past it.
import { expect, it } from 'vitest';
import { Q, X, Z, contractsOf, markOf, memoryWorld, schemaOf, text, without } from './support';
import type { Window, World } from './support';

const XC = 'schemas/x.contracts.json';
const TWO = 'schemas/x-2.json';

type Arrange = (w: World, one: Window) => Promise<unknown>;

const ROWS = ['none', 'own', 'foreign', 'unknown', 'newer', 'unread'] as const;

type Row = (typeof ROWS)[number];
const put =
  (content: string): Arrange =>
  (w) =>
    w.put(X.file, content);
/** What lies in x.json. */
const FILES: Record<Row, Record<string, Arrange>> = {
  none: { 'no file': (w) => w.remove(X.file) },
  own: {
    'the schema as it was': async () => {},
    'edited by another': put(text(schemaOf(X.id, 'x', 'theirs'))),
    'the id of X, the rest is damaged': put('{"id":"sch_x","nodes":7}'),
  },
  foreign: {
    'schema Z': put(text(schemaOf(Z.id, 'z'))),
    'a schema not in the project': put(text(schemaOf('sch_third', 'third'))),
    'the id in another case': put(text(schemaOf('SCH_X', 'x'))),
    'the id with a space': put(text(schemaOf('sch_x ', 'x'))),
    'a name of the prototype': put(text({ ...schemaOf('sch_x', 'x'), id: 'constructor' })),
    'another schema of a newer format': put(text({ ...schemaOf('sch_n', 'n'), formatVersion: 2 })),
    'another schema, damaged': put('{"id":"sch_third","nodes":7}'),
  },
  unknown: {
    'not JSON': put('<<<<<<< HEAD\n{"id":"sch_third"}'),
    'an empty file': put(''),
    null: put('null'),
    'a list': put('[{"id":"sch_third"}]'),
    'no id': put('{"nodes":[{"id":"sch_third"}]}'),
    'an id that is a number': put('{"id":7}'),
    'an empty id': put('{"id":""}'),
    'an id that could not be decoded': put(text(schemaOf('sch_\uFFFD', 'x'))),
  },
  newer: {
    'the next format': put(text({ ...schemaOf(X.id, 'x'), formatVersion: 2 })),
    'a format of the far future': put('{"formatVersion":99,"id":"sch_x"}'),
  },
  unread: {
    'a failed reading': async (_w, one) => {
      one.st.break('readBytes', X.file);
      one.st.break('readText', X.file);
    },
    'a folder of that name': async (w) => {
      await w.remove(X.file);
      await w.inner.mkdir(w.path(X.file));
    },
  },
};

const COLUMNS = ['entry', 'lost', 'taken', 'absent', 'broken', 'shared'] as const;

type Column = (typeof COLUMNS)[number];
const lose = (w: World) => w.edit((all) => all.filter((e) => e.id !== X.id));
/** What project.json says. */
const MANIFESTS: Record<Column | 'future', Record<string, Arrange>> = {
  entry: { 'the entry is there': async () => {} },
  lost: { 'the entry is gone': lose },
  taken: {
    'the path is of Q': (w) =>
      w.edit((all) => all.map((e) => (e.id === X.id ? { id: Q.id, file: X.file, name: 'q' } : e))),
  },
  absent: { 'no project.json': (w) => w.remove('project.json') },
  broken: {
    'not JSON': (w) => w.put('project.json', '{oops'),
    'a failed reading': async (_w, one) => one.st.break('readText', 'project.json'),
  },
  // SSD-796: put right by the id inside the file; when that is of neither, the same as `broken`
  shared: {
    'two entries of one file': (w) =>
      w.edit((all) => [...all, { id: Q.id, file: X.file, name: 'q' }]),
    'two entries of one file, that of X the last': (w) =>
      w.edit((all) => [{ id: Q.id, file: X.file, name: 'q' }, ...all]),
  },
  future: {
    'a newer format': async (w) =>
      w.put('project.json', text({ ...(await w.raw()), formatVersion: 2 })),
  },
};

/**
 * `here`: written to x.json; `free`: to the next free name; `half`: to x.json, but project.json refused; `beside`: the
 * contracts alone, project.json as it was, and the answer says that the schema is gone (SSD-798, G-26; SSD-877).
 */
type Outcome = 'here' | 'free' | 'half' | 'beside' | readonly string[];
const no = (...codes: string[]): readonly string[] => codes;

type Table = Record<Row, Record<Column, Outcome>>;

const SAVE: Table = {
  // a save puts the file there, and with it the owner (SSD-796, G-26)
  none: {
    entry: 'here',
    lost: 'here',
    taken: 'free',
    absent: 'here',
    broken: 'half',
    shared: 'here',
  },
  own: {
    entry: 'here',
    lost: 'here',
    taken: 'free',
    absent: 'here',
    broken: 'half',
    shared: 'here',
  },
  foreign: {
    entry: no('schema_mismatch'),
    lost: 'free',
    taken: 'free',
    absent: no('schema_mismatch'),
    broken: no('manifest_unreadable'),
    shared: no('manifest_unreadable'),
  },
  unknown: {
    entry: 'here',
    lost: 'free',
    taken: 'free',
    absent: 'here',
    broken: 'half',
    shared: 'here',
  },
  newer: {
    entry: no('newer_version'),
    lost: no('newer_version'),
    taken: no('newer_version'),
    absent: no('newer_version'),
    broken: no('newer_version'),
    shared: no('newer_version'),
  },
  unread: {
    entry: no('io'),
    lost: no('io'),
    taken: no('io'),
    absent: no('io'),
    broken: no('io'),
    shared: no('io'),
  },
};

/** The order of FR-14: project.json, the path, the file of the schema, the lost entry without a file. */
const everywhere = (code: string): Record<Column, Outcome> => ({
  entry: no(code),
  lost: no(code),
  taken: no('contracts_path_conflict'),
  absent: no(code),
  broken: no('manifest_unreadable'),
  // the owner is asked with project.json: only its own file, newer or not, gets past that
  shared: no(code === 'newer_version' ? code : 'manifest_unreadable'),
});
const passes: Record<Column, Outcome> = {
  entry: 'here',
  lost: 'here',
  taken: no('contracts_path_conflict'),
  absent: 'here',
  broken: no('manifest_unreadable'),
  shared: no('manifest_unreadable'),
};
const CONTRACTS: Table = {
  none: { ...passes, entry: 'beside', lost: 'beside', absent: 'beside' },
  own: { ...passes, shared: 'here' },
  foreign: everywhere('schema_mismatch'),
  // SSD-798, G-29: no entry comes back to a file that does not say whose it is
  unknown: { ...passes, lost: no('schema_not_found') },
  newer: everywhere('newer_version'),
  unread: everywhere('io'),
};
/** "Start over" has no exception for the contracts that lie there (G-26; SSD-877, FR-7). */
const STARTED_OVER: Table = {
  ...CONTRACTS,
  none: { ...everywhere('schema_not_found') },
};

/** The errors of the file itself come first (FR-3). Where FR-15 names two reasons at once, either may be told. */
const RENAME: Table = {
  none: {
    entry: no('not_found'),
    lost: no('not_found'),
    taken: no('not_found', 'schema_not_found'),
    absent: no('not_found'),
    broken: no('not_found'),
    shared: no('not_found'),
  },
  own: {
    entry: 'here',
    lost: 'here',
    taken: no('schema_not_found'),
    absent: 'here',
    broken: no('manifest_unreadable'),
    shared: 'here',
  },
  foreign: {
    entry: no('schema_mismatch'),
    lost: no('schema_not_found'),
    taken: no('schema_not_found'),
    absent: no('schema_mismatch'),
    broken: no('manifest_unreadable'),
    shared: no('manifest_unreadable'),
  },
  unknown: {
    entry: no('corrupt'),
    lost: no('corrupt', 'schema_not_found'),
    taken: no('corrupt', 'schema_not_found'),
    absent: no('corrupt'),
    broken: no('corrupt'),
    shared: no('corrupt'),
  },
  newer: {
    entry: no('newer_version'),
    lost: no('newer_version'),
    taken: no('newer_version', 'schema_not_found'),
    absent: no('newer_version'),
    broken: no('newer_version'),
    shared: no('newer_version'),
  },
  unread: {
    entry: no('io'),
    lost: no('io'),
    taken: no('io', 'schema_not_found'),
    absent: no('io'),
    broken: no('io'),
    shared: no('io'),
  },
};
/** A rename reads the whole schema, so what is damaged or newer answers for itself before its owner is asked. */
const RENAME_OWN_ERRORS: Record<string, string> = {
  'the id of X, the rest is damaged': 'corrupt',
  'another schema, damaged': 'corrupt',
  'another schema of a newer format': 'newer_version',
};
// no rule for these: a reserved id is an error of the file, an undecoded one is neither the own nor another's
const RENAME_NO_RULE = ['a name of the prototype', 'an id that could not be decoded'];

type Answer = {
  ok: boolean;
  error?: { code: string; isSchemaWritten?: boolean; isSchemaLost?: boolean };
  isWritten?: boolean;
  aside?: string | null;
  isLost?: boolean;
};
interface Op {
  table: Table;
  act: (one: Window) => Promise<Answer>;
  /** The file the operation writes beside project.json, for the file of the schema. */
  target: (schema: string) => string;
}
const contractsOp = (table: Table, act: Op['act']): Op => ({ table, act, target: () => XC });
const OPS: Record<string, Op> = {
  save: { table: SAVE, act: (one) => one.save(X.id, 'edit') as never, target: (file) => file },
  rename: { table: RENAME, act: (one) => one.rename(X.id, 'New') as never, target: (file) => file },
  contracts: contractsOp(CONTRACTS, (one) => one.contracts(X.id, '/edit') as never),
  'start over': contractsOp(STARTED_OVER, (one) => one.startOver(X.id) as never),
};

const isBak = (name: string) => name.endsWith('.bak.json');

/** One cell: what is wrong with it, or nothing. */
async function cell(op: string, row: Row, file: string, column: Column | 'future', way: string) {
  const { table, act, target } = OPS[op]!;
  const w = await memoryWorld([X, Z], true);
  const one = await w.open();

  await FILES[row][file]!(w, one);
  await MANIFESTS[column][way]!(w, one);
  const [before, folders] = [await w.snap(), await w.inner.list(w.dir)];

  one.st.log = [];
  const r = await act(one);
  const after = await w.snap();
  const wrong: string[] = [];
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((n) => before[n] !== after[n])
    .sort();
  let want: Outcome = column === 'future' ? no('manifest_unreadable') : table[row][column];

  // of project.json of a newer format nothing more is asked, whatever is in the file
  if (column === 'future' && op === 'rename' && typeof RENAME[row].broken !== 'string') {
    want = RENAME[row].broken;
  }

  if (op === 'rename' && file in RENAME_OWN_ERRORS) {
    want = no(
      RENAME_OWN_ERRORS[file]!,
      ...(['lost', 'taken'].includes(column) ? ['schema_not_found'] : []),
    );
  }

  if (typeof want !== 'string') {
    if (r.ok || !want.includes(r.error!.code)) {
      wrong.push(`wanted ${want.join(' or ')}`);
    }

    if (changed.length > 0) {
      wrong.push(`changed ${changed.join()}`);
    }

    if (r.error?.isSchemaWritten) {
      wrong.push('schemaWritten');
    }

    if (r.error?.code === 'schema_not_found' && op !== 'rename' && r.error.isSchemaLost !== true) {
      wrong.push('no word that the schema is gone');
    }

    if (op !== 'save' && op !== 'rename' && (r.isWritten !== false || r.aside !== null)) {
      wrong.push(`written ${r.isWritten}, aside ${r.aside}`);
    }

    if (JSON.stringify(await w.inner.list(w.dir)) !== JSON.stringify(folders)) {
      wrong.push('folders');
    }

    const writes = one.st.log.filter((c) => !/^(read|exists|list)/.test(c.op));

    if (writes.length > 0) {
      wrong.push(`asked for ${writes.map((c) => c.op).join()}`);
    }
  } else {
    const schema = want === 'free' ? TWO : X.file;
    const to = target(schema);
    const files = changed.filter((n) => !isBak(n));
    const expected = want === 'half' || want === 'beside' ? [to] : ['project.json', to].sort();

    if (JSON.stringify(files) !== JSON.stringify(expected)) {
      wrong.push(`changed ${files.join()}`);
    }

    if (want === 'half') {
      if (r.ok || r.error!.code !== 'manifest_unreadable' || r.error!.isSchemaWritten !== true) {
        wrong.push('wanted manifest_unreadable with schemaWritten');
      }
    } else if (want === 'beside') {
      if (!r.ok || r.isLost !== true) {
        wrong.push('wanted ok with lost');
      }
    } else {
      if (!r.ok) {
        wrong.push(`wanted ok, got ${r.error!.code}`);
      }

      if ((await w.fileOf(X.id)) !== schema) {
        wrong.push(`the entry names ${await w.fileOf(X.id)}`);
      }
    }

    const doc = JSON.parse(after[to] ?? '{}') as Record<string, unknown> & { edges?: object };

    if (op === 'save' && (doc.id !== X.id || markOf(doc as never) !== 'edit')) {
      wrong.push('no edit');
    }

    if (op === 'rename' && (doc.id !== X.id || doc.name !== 'New')) {
      wrong.push('no name');
    }

    if (op === 'contracts' && (doc.schemaId !== X.id || !after[to]!.includes('/edit'))) {
      wrong.push('no contracts');
    }

    if (op === 'start over') {
      if (doc.schemaId !== X.id || JSON.stringify(doc.edges) !== '{}') {
        wrong.push('not empty');
      }

      const copies = changed.filter(isBak);

      if (copies.length !== 1 || after[copies[0]!] !== before[to]) {
        wrong.push('no copy');
      }
    }
  }

  return wrong.map(
    (why) => `${op}, ${file}, ${way}: ${why}; answer ${r.ok ? 'ok' : r.error!.code}`,
  );
}

const CELLS = ROWS.flatMap((row) => COLUMNS.map((column) => [row, column] as const));

it('the table has 36 cells', () => {
  expect(CELLS).toHaveLength(36);
});

it.each(Object.keys(OPS).flatMap((op) => CELLS.map(([row, column]) => [op, row, column] as const)))(
  '%s: the file is %s, project.json is %s',
  async (op, row, column) => {
    const bad: string[] = [];
    let runs = 0;

    for (const file of Object.keys(FILES[row])) {
      for (const way of Object.keys(MANIFESTS[column])) {
        if (op === 'rename' && RENAME_NO_RULE.includes(file)) {
          continue;
        }

        bad.push(...(await cell(op, row, file, column, way)));
        runs += 1;
      }
    }

    expect(bad).toEqual([]);
    expect(runs).toBeGreaterThan(0);
  },
);

it.each(Object.keys(OPS))('%s: project.json of a newer format, nothing is written', async (op) => {
  for (const row of ROWS) {
    for (const file of Object.keys(FILES[row])) {
      if (op !== 'rename' || !RENAME_NO_RULE.includes(file)) {
        expect(await cell(op, row, file, 'future', 'a newer format')).toEqual([]);
      }
    }
  }
});

it.each<[string, string, string]>([
  ['the contracts of Z', text(contractsOf(Z.id)), TWO],
  ['the contracts of a schema that is gone', text(contractsOf('sch_gone')), TWO],
  ['contracts that do not say whose they are', '{oops', TWO],
  ['the contracts of X', text(contractsOf(X.id)), X.file],
])('the entry and the file are gone, next to it are %s', async (_l, contracts, file) => {
  const w = await memoryWorld();
  const one = await w.open();

  await lose(w);
  await w.remove(X.file);
  await w.put(XC, contracts);
  const before = await w.snap();

  expect((await one.save(X.id, 'edit')).ok).toBe(true);
  expect(await w.fileOf(X.id)).toBe(file);
  expect(without(await w.snap(), 'project.json', file)).toEqual(without(before, 'project.json'));
});

it.each(['save', 'rename', 'contracts', 'start over'])(
  '%s: X is neither in the window nor on the disk: schema_not_found, whatever is in the file',
  async (op) => {
    const w = await memoryWorld();
    const one = await w.open();

    expect((await one.drop(X.id)).ok).toBe(true);
    await w.put(X.file, text(schemaOf(Z.id, 'z')));
    const before = await w.snap();

    one.st.log = [];
    const r =
      op === 'contracts'
        ? await one.contracts(X.id, '/edit', { kind: 'absent' })
        : await OPS[op]!.act(one);

    expect(r).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(await w.snap()).toEqual(before);
  },
);

it('no project.json and no folders: the save makes none (FR-11)', async () => {
  const w = await memoryWorld();
  const one = await w.open();

  for (const name of Object.keys(await w.snap())) {
    await w.remove(name);
  }

  await w.inner.removeEmptyDir(w.path('schemas'));
  await w.inner.removeEmptyDir(w.dir);
  await one.save(X.id, 'edit').catch(() => null);
  expect(one.st.log.map((c) => c.op)).not.toContain('mkdir');
});
