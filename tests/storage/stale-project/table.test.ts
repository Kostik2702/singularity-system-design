// @vitest-environment node
// SSD-829 (tester): "the schema file x project.json" for a save, a rename, a write of the contracts and a start over.
// SAVE is the table of the ticket (FR-7, FR-10 ... FR-13), typed in; RENAME is FR-3 and FR-15, CONTRACTS is FR-14. The
// code under test is asked for nothing but its answer; the files are read past it.
import { expect, it } from 'vitest';
import {
  SCHEMA_Q,
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  markOf,
  memoryWorld,
  schemaOf,
  toJsonText,
  without,
} from './support';
import type { Window, World } from './support';

const CONTRACTS_PATH_X = 'schemas/x.contracts.json';
const TWO = 'schemas/x-2.json';

type Arrange = (world: World, one: Window) => Promise<unknown>;

const ROWS = ['none', 'own', 'foreign', 'unknown', 'newer', 'unread'] as const;

type Row = (typeof ROWS)[number];

function put(content: string): Arrange {
  return (world) => world.put(SCHEMA_X.file, content);
}

/** What lies in x.json. */
const FILES: Record<Row, Record<string, Arrange>> = {
  none: { 'no file': (world) => world.remove(SCHEMA_X.file) },
  own: {
    'the schema as it was': async () => {},
    'edited by another': put(toJsonText(schemaOf(SCHEMA_X.id, 'x', 'theirs'))),
    'the id of X, the rest is damaged': put('{"id":"sch_x","nodes":7}'),
  },
  foreign: {
    'schema Z': put(toJsonText(schemaOf(SCHEMA_Z.id, 'z'))),
    'a schema not in the project': put(toJsonText(schemaOf('sch_third', 'third'))),
    'the id in another case': put(toJsonText(schemaOf('SCH_X', 'x'))),
    'the id with a space': put(toJsonText(schemaOf('sch_x ', 'x'))),
    'a name of the prototype': put(toJsonText({ ...schemaOf('sch_x', 'x'), id: 'constructor' })),
    'another schema of a newer format': put(
      toJsonText({ ...schemaOf('sch_n', 'n'), formatVersion: 2 }),
    ),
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
    'an id that could not be decoded': put(toJsonText(schemaOf('sch_\uFFFD', 'x'))),
  },
  newer: {
    'the next format': put(toJsonText({ ...schemaOf(SCHEMA_X.id, 'x'), formatVersion: 2 })),
    'a format of the far future': put('{"formatVersion":99,"id":"sch_x"}'),
  },
  unread: {
    'a failed reading': async (_, one) => {
      one.storage.break('readBytes', SCHEMA_X.file);
      one.storage.break('readText', SCHEMA_X.file);
    },
    'a folder of that name': async (world) => {
      await world.remove(SCHEMA_X.file);
      await world.inner.mkdir(world.path(SCHEMA_X.file));
    },
  },
};

const COLUMNS = ['entry', 'lost', 'taken', 'absent', 'broken', 'shared'] as const;

type Column = (typeof COLUMNS)[number];

function lose(world: World) {
  return world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
}

/** What project.json says. */
const MANIFESTS: Record<Column | 'future', Record<string, Arrange>> = {
  entry: { 'the entry is there': async () => {} },
  lost: { 'the entry is gone': lose },
  taken: {
    'the path is of Q': (world) =>
      world.edit((all) =>
        all.map((entry) =>
          entry.id === SCHEMA_X.id ? { id: SCHEMA_Q.id, file: SCHEMA_X.file, name: 'q' } : entry,
        ),
      ),
  },
  absent: { 'no project.json': (world) => world.remove('project.json') },
  broken: {
    'not JSON': (world) => world.put('project.json', '{oops'),
    'a failed reading': async (_, one) => one.storage.break('readText', 'project.json'),
  },
  // SSD-796: put right by the id inside the file; when that is of neither, the same as `broken`
  shared: {
    'two entries of one file': (world) =>
      world.edit((all) => [...all, { id: SCHEMA_Q.id, file: SCHEMA_X.file, name: 'q' }]),
    'two entries of one file, that of X the last': (world) =>
      world.edit((all) => [{ id: SCHEMA_Q.id, file: SCHEMA_X.file, name: 'q' }, ...all]),
  },
  future: {
    'a newer format': async (world) =>
      world.put('project.json', toJsonText({ ...(await world.raw()), formatVersion: 2 })),
  },
};

/**
 * `here`: written to x.json; `free`: to the next free name; `half`: to x.json, but project.json refused; `beside`: the
 * contracts alone, project.json as it was, and the answer says that the schema is gone (SSD-798, G-26; SSD-877).
 */
type Outcome = 'here' | 'free' | 'half' | 'beside' | readonly string[];

function no(...codes: string[]): readonly string[] {
  return codes;
}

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
function everywhere(code: string): Record<Column, Outcome> {
  return {
    entry: no(code),
    lost: no(code),
    taken: no('contracts_path_conflict'),
    absent: no(code),
    broken: no('manifest_unreadable'),
    // the owner is asked with project.json: only its own file, newer or not, gets past that
    shared: no(code === 'newer_version' ? code : 'manifest_unreadable'),
  };
}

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

function contractsOp(table: Table, act: Op['act']): Op {
  return { table, act, target: () => CONTRACTS_PATH_X };
}

const OPS: Record<string, Op> = {
  save: {
    table: SAVE,
    act: (one) => one.save(SCHEMA_X.id, 'edit') as never,
    target: (file) => file,
  },
  rename: {
    table: RENAME,
    act: (one) => one.rename(SCHEMA_X.id, 'New') as never,
    target: (file) => file,
  },
  contracts: contractsOp(CONTRACTS, (one) => one.contracts(SCHEMA_X.id, '/edit') as never),
  'start over': contractsOp(STARTED_OVER, (one) => one.startOver(SCHEMA_X.id) as never),
};

function isBackup(name: string) {
  return name.endsWith('.bak.json');
}

/** One cell: what is wrong with it, or nothing. */
async function cell(op: string, row: Row, file: string, column: Column | 'future', way: string) {
  const { table, act, target } = OPS[op]!;
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z], { hasFileIds: true });
  const one = await world.open();

  await FILES[row][file]!(world, one);
  await MANIFESTS[column][way]!(world, one);
  const [before, folders] = [await world.snap(), await world.inner.list(world.dir)];

  one.storage.log = [];
  const result = await act(one);
  const after = await world.snap();
  const wrong: string[] = [];
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => before[key] !== after[key])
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
    if (result.ok || !want.includes(result.error!.code)) {
      wrong.push(`wanted ${want.join(' or ')}`);
    }

    if (changed.length > 0) {
      wrong.push(`changed ${changed.join()}`);
    }

    if (result.error?.isSchemaWritten) {
      wrong.push('schemaWritten');
    }

    if (
      result.error?.code === 'schema_not_found' &&
      op !== 'rename' &&
      result.error.isSchemaLost !== true
    ) {
      wrong.push('no word that the schema is gone');
    }

    if (op !== 'save' && op !== 'rename' && (result.isWritten !== false || result.aside !== null)) {
      wrong.push(`written ${result.isWritten}, aside ${result.aside}`);
    }

    if (JSON.stringify(await world.inner.list(world.dir)) !== JSON.stringify(folders)) {
      wrong.push('folders');
    }

    const writes = one.storage.log.filter((call) => !/^(read|exists|list)/.test(call.op));

    if (writes.length > 0) {
      wrong.push(`asked for ${writes.map((write) => write.op).join()}`);
    }
  } else {
    const schema = want === 'free' ? TWO : SCHEMA_X.file;
    const to = target(schema);
    const files = changed.filter((name) => !isBackup(name));
    const expected = want === 'half' || want === 'beside' ? [to] : ['project.json', to].sort();

    if (JSON.stringify(files) !== JSON.stringify(expected)) {
      wrong.push(`changed ${files.join()}`);
    }

    if (want === 'half') {
      if (
        result.ok ||
        result.error!.code !== 'manifest_unreadable' ||
        result.error!.isSchemaWritten !== true
      ) {
        wrong.push('wanted manifest_unreadable with schemaWritten');
      }
    } else if (want === 'beside') {
      if (!result.ok || result.isLost !== true) {
        wrong.push('wanted ok with lost');
      }
    } else {
      if (!result.ok) {
        wrong.push(`wanted ok, got ${result.error!.code}`);
      }

      if ((await world.fileOf(SCHEMA_X.id)) !== schema) {
        wrong.push(`the entry names ${await world.fileOf(SCHEMA_X.id)}`);
      }
    }

    const doc = JSON.parse(after[to] ?? '{}') as Record<string, unknown> & { edges?: object };

    if (op === 'save' && (doc.id !== SCHEMA_X.id || markOf(doc as never) !== 'edit')) {
      wrong.push('no edit');
    }

    if (op === 'rename' && (doc.id !== SCHEMA_X.id || doc.name !== 'New')) {
      wrong.push('no name');
    }

    if (op === 'contracts' && (doc.schemaId !== SCHEMA_X.id || !after[to]!.includes('/edit'))) {
      wrong.push('no contracts');
    }

    if (op === 'start over') {
      if (doc.schemaId !== SCHEMA_X.id || JSON.stringify(doc.edges) !== '{}') {
        wrong.push('not empty');
      }

      const copies = changed.filter(isBackup);

      if (copies.length !== 1 || after[copies[0]!] !== before[to]) {
        wrong.push('no copy');
      }
    }
  }

  return wrong.map(
    (why) => `${op}, ${file}, ${way}: ${why}; answer ${result.ok ? 'ok' : result.error!.code}`,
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
  ['the contracts of Z', toJsonText(contractsOf(SCHEMA_Z.id)), TWO],
  ['the contracts of a schema that is gone', toJsonText(contractsOf('sch_gone')), TWO],
  ['contracts that do not say whose they are', '{oops', TWO],
  ['the contracts of X', toJsonText(contractsOf(SCHEMA_X.id)), SCHEMA_X.file],
])('the entry and the file are gone, next to it are %s', async (_, contracts, file) => {
  const world = await memoryWorld();
  const one = await world.open();

  await lose(world);
  await world.remove(SCHEMA_X.file);
  await world.put(CONTRACTS_PATH_X, contracts);
  const before = await world.snap();

  expect((await one.save(SCHEMA_X.id, 'edit')).ok).toBe(true);
  expect(await world.fileOf(SCHEMA_X.id)).toBe(file);
  expect(without(await world.snap(), 'project.json', file)).toEqual(
    without(before, 'project.json'),
  );
});

it.each(['save', 'rename', 'contracts', 'start over'])(
  '%s: X is neither in the window nor on the disk: schema_not_found, whatever is in the file',
  async (op) => {
    const world = await memoryWorld();
    const one = await world.open();

    expect((await one.drop(SCHEMA_X.id)).ok).toBe(true);
    await world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_Z.id, 'z')));
    const before = await world.snap();

    one.storage.log = [];
    const result =
      op === 'contracts'
        ? await one.contracts(SCHEMA_X.id, '/edit', { kind: 'absent' })
        : await OPS[op]!.act(one);

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(await world.snap()).toEqual(before);
  },
);

it('no project.json and no folders: the save makes none (FR-11)', async () => {
  const world = await memoryWorld();
  const one = await world.open();

  for (const name of Object.keys(await world.snap())) {
    await world.remove(name);
  }

  await world.inner.removeEmptyDir(world.path('schemas'));
  await world.inner.removeEmptyDir(world.dir);
  await one.save(SCHEMA_X.id, 'edit').catch(() => null);
  expect(one.storage.log.map((call) => call.op)).not.toContain('mkdir');
});
