// @vitest-environment node
// The state of the schema file against that of project.json for a save, a rename, a write of the contracts and a start
// over, typed in as tables. The files are read past the code under test.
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
  // put right by the id inside the file; when that is of neither, the same as `broken`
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
 * `here`: written to x.json; `free`: to the next free name; `half`: to x.json, project.json refused; `beside`: the
 * contracts alone, project.json as it was, and the answer says the schema is gone.
 */
type Outcome = 'here' | 'free' | 'half' | 'beside' | readonly string[];

function no(...codes: string[]): readonly string[] {
  return codes;
}

type Table = Record<Row, Record<Column, Outcome>>;

const SAVE: Table = {
  // a save puts the file there, and with it the owner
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

/** The order of the checks: project.json, the path, the file of the schema, the lost entry without a file. */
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
  // no entry comes back to a file that does not say whose it is
  unknown: { ...passes, lost: no('schema_not_found') },
  newer: everywhere('newer_version'),
  unread: everywhere('io'),
};
/** "Start over" has no exception for the contracts that lie there. */
const STARTED_OVER: Table = {
  ...CONTRACTS,
  none: { ...everywhere('schema_not_found') },
};

/** The errors of the file itself come first. Where two reasons hold at once, either may be told. */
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

interface Answer {
  ok: boolean;
  error?: { code: string; isSchemaWritten?: boolean; isSchemaLost?: boolean };
  isWritten?: boolean;
  aside?: string | null;
  isLost?: boolean;
}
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

interface Cell {
  op: string;
  row: Row;
  file: string;
  column: Column | 'future';
  way: string;
}

/** What the table asks of one cell. */
function wantedOf({ op, row, file, column }: Cell): Outcome {
  if (op === 'rename' && file in RENAME_OWN_ERRORS) {
    const codes = [RENAME_OWN_ERRORS[file]!];

    if (['lost', 'taken'].includes(column)) {
      codes.push('schema_not_found');
    }

    return no(...codes);
  }

  if (column !== 'future') {
    return OPS[op]!.table[row][column];
  }

  // of project.json of a newer format nothing more is asked, whatever is in the file
  const { broken } = RENAME[row];

  return op === 'rename' && typeof broken !== 'string' ? broken : no('manifest_unreadable');
}

/** A cell that was run: the disk before and after, and the answer. */
interface Ran {
  op: string;
  world: World;
  one: Window;
  result: Answer;
  before: Record<string, string>;
  after: Record<string, string>;
  folders: unknown;
  changed: string[];
}

// a refusal always carries its error
function errorOf(result: Answer) {
  return result.error!;
}

function isContractsOp(op: string): boolean {
  return op !== 'save' && op !== 'rename';
}

function isSilentOfLoss({ op, result }: Ran): boolean {
  const isNotFound = result.error?.code === 'schema_not_found';

  return isNotFound && op !== 'rename' && errorOf(result).isSchemaLost !== true;
}

/** What a refusal says beside its code. */
function wrongSigns(ran: Ran): string[] {
  const { op, result } = ran;
  const wrong: string[] = [];

  if (result.error?.isSchemaWritten) {
    wrong.push('schemaWritten');
  }

  if (isSilentOfLoss(ran)) {
    wrong.push('no word that the schema is gone');
  }

  if (isContractsOp(op) && (result.isWritten !== false || result.aside !== null)) {
    wrong.push(`written ${result.isWritten}, aside ${result.aside}`);
  }

  return wrong;
}

async function wrongRefused(ran: Ran, want: readonly string[]): Promise<string[]> {
  const { world, one, result, folders, changed } = ran;
  const wrong: string[] = [];

  if (result.ok || !want.includes(errorOf(result).code)) {
    wrong.push(`wanted ${want.join(' or ')}`);
  }

  if (changed.length > 0) {
    wrong.push(`changed ${changed.join()}`);
  }

  wrong.push(...wrongSigns(ran));

  const foldersNow = await world.inner.list(world.dir);

  if (JSON.stringify(foldersNow) !== JSON.stringify(folders)) {
    wrong.push('folders');
  }

  const writes = one.storage.log.filter((call) => !/^(read|exists|list)/.test(call.op));

  if (writes.length > 0) {
    wrong.push(`asked for ${writes.map((write) => write.op).join()}`);
  }

  return wrong;
}

function isHalf({ result }: Ran): boolean {
  return (
    !result.ok &&
    errorOf(result).code === 'manifest_unreadable' &&
    errorOf(result).isSchemaWritten === true
  );
}

async function wrongAnswer(ran: Ran, want: Outcome, schema: string): Promise<string[]> {
  const { world, result } = ran;

  if (want === 'half') {
    return isHalf(ran) ? [] : ['wanted manifest_unreadable with schemaWritten'];
  }

  if (want === 'beside') {
    return result.ok && result.isLost === true ? [] : ['wanted ok with lost'];
  }

  const wrong: string[] = [];

  if (!result.ok) {
    wrong.push(`wanted ok, got ${errorOf(result).code}`);
  }

  const named = await world.fileOf(SCHEMA_X.id);

  if (named !== schema) {
    wrong.push(`the entry names ${named}`);
  }

  return wrong;
}

type Doc = Record<string, unknown> & { edges?: object };

function hasEdit(doc: Doc): boolean {
  return doc.id === SCHEMA_X.id && markOf(doc as never) === 'edit';
}

function wrongStartedOver({ before, after, changed }: Ran, doc: Doc, to: string): string[] {
  const wrong: string[] = [];

  if (doc.schemaId !== SCHEMA_X.id || JSON.stringify(doc.edges) !== '{}') {
    wrong.push('not empty');
  }

  const copies = changed.filter(isBackup);

  if (copies.length !== 1 || after[copies[0]!] !== before[to]) {
    wrong.push('no copy');
  }

  return wrong;
}

/** What the written file `to` holds. */
function wrongDoc(ran: Ran, to: string): string[] {
  const { op, after } = ran;
  const doc = JSON.parse(after[to] ?? '{}') as Doc;

  if (op === 'save') {
    return hasEdit(doc) ? [] : ['no edit'];
  }

  if (op === 'rename') {
    return doc.id === SCHEMA_X.id && doc.name === 'New' ? [] : ['no name'];
  }

  if (op === 'contracts') {
    const isThere = doc.schemaId === SCHEMA_X.id && after[to]!.includes('/edit');

    return isThere ? [] : ['no contracts'];
  }

  return wrongStartedOver(ran, doc, to);
}

async function wrongDone(ran: Ran, want: Outcome): Promise<string[]> {
  const schema = want === 'free' ? TWO : SCHEMA_X.file;
  const to = OPS[ran.op]!.target(schema);
  const files = ran.changed.filter((name) => !isBackup(name));
  const expected = want === 'half' || want === 'beside' ? [to] : ['project.json', to].sort();
  const wrong: string[] = [];

  if (JSON.stringify(files) !== JSON.stringify(expected)) {
    wrong.push(`changed ${files.join()}`);
  }

  wrong.push(...(await wrongAnswer(ran, want, schema)), ...wrongDoc(ran, to));

  return wrong;
}

async function runCell({ op, row, file, column, way }: Cell): Promise<Ran> {
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z], { hasFileIds: true });
  const one = await world.open();

  await FILES[row][file]!(world, one);
  await MANIFESTS[column][way]!(world, one);
  const [before, folders] = [await world.snap(), await world.inner.list(world.dir)];

  one.storage.log = [];
  const result = await OPS[op]!.act(one);
  const after = await world.snap();
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => before[key] !== after[key])
    .sort();

  return { op, world, one, result, before, after, folders, changed };
}

/** One cell: what is wrong with it, or nothing. */
async function cell(task: Cell) {
  const { op, file, way } = task;
  const ran = await runCell(task);
  const want = wantedOf(task);
  const wrong =
    typeof want === 'string' ? await wrongDone(ran, want) : await wrongRefused(ran, want);
  const { result } = ran;

  return wrong.map(
    (why) => `${op}, ${file}, ${way}: ${why}; answer ${result.ok ? 'ok' : errorOf(result).code}`,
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

        bad.push(...(await cell({ op, row, file, column, way })));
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
        expect(await cell({ op, row, file, column: 'future', way: 'a newer format' })).toEqual([]);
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
