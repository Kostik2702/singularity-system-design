// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { loadSchema, openProject } from '@/storage/projects';
import {
  DIR,
  TempDisk,
  CONTRACTS_PATH_X,
  CONTRACTS_PATH_Y,
  arrive,
  calm,
  ok,
  openScreen,
  putProject,
  readBack,
  watch,
} from './support';

let reported: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** What the disk showed at the moment the open ended, and what was stolen from the writes by then. */
const nothingYet = { opened: false, stolen: [] };

const APART_EDITS = 'a node and a contract added apart';

function expectWrittenBeforeOpened(
  order: string[],
  { first, second }: { first: string; second: string },
) {
  expect(order.slice(0, order.indexOf('opened') + 1)).toEqual([
    `written ${first}`,
    'written project.json',
    `written ${second}`,
    'written project.json',
    'opened',
  ]);
}

/** Arranges the refusals the case is named after. */
function failWrites(disk: Awaited<ReturnType<typeof openScreen>>['disk'], what: string) {
  if (what.startsWith('the schema file')) {
    disk.failOn('writeText', '/x.json', 1);
  }

  if (what.endsWith('the contracts file')) {
    disk.failOn('writeText', '/x.contracts.json', 1);
  }

  if (what.startsWith('project.json')) {
    disk.failOn('writeText', (path) => {
      const last = disk.events.filter((event) => event !== 'written project.json').at(-1);

      return path.endsWith('/project.json') && last === 'written x.contracts.json';
    });
  }
}

describe('the open waits for both parts of the final save', () => {
  it.each([
    [APART_EDITS, 'x.json', 'x.contracts.json'],
    ['a reversal, one step over both parts', 'x.contracts.json', 'x.json'],
  ] as const)('%s: first %s, then %s', async (edits, first, second) => {
    const screen = await openScreen({ autosave: true });

    if (edits === APART_EDITS) {
      screen.addNode('N');
      screen.addContract('C');
    } else {
      screen.reverse();
    }

    const one = screen.disk.hold('writeText', `/${first}`, 'temp');
    const two = screen.disk.hold('writeText', `/${second}`, 'temp');
    const open = screen.closeAndOpen();

    await arrive(one, first);
    await calm();
    expect({ opened: open.settled(), stolen: screen.disk.stolen }).toEqual(nothingYet);

    one.release();
    await arrive(two, second);
    await calm();
    expect({ opened: open.settled(), stolen: screen.disk.stolen }).toEqual(nothingYet);

    two.release();
    const project = ok(await open.end());

    expectWrittenBeforeOpened(screen.disk.events, { first, second });
    expect(screen.disk.stolen).toEqual([]);
    expect(project.manifest).toEqual(await screen.files.manifest());
    expect(await readBack(screen.disk, project)).toEqual(
      edits === APART_EDITS
        ? { nodes: ['Of s_x', 'Billing', 'N'], from: 'n_1', contracts: ['c_1', 'C'] }
        : { nodes: ['Of s_x', 'Billing'], from: 'n_2', contracts: ['c_1'] },
    );
    const doc = (await screen.files.json(CONTRACTS_PATH_X.contracts)) as {
      edges: { e_1: { responsibility: object }[] };
    };

    // The sides of the edge changed places, so what the sender answers for is now what the receiver does
    expect(doc.edges.e_1[0]!.responsibility).toEqual(
      edits === APART_EDITS ? { from: 'A' } : { to: 'A' },
    );
    expect(reported).not.toHaveBeenCalled();
  });
});

describe('an edit made while an earlier write ran', () => {
  it.each([
    ['a node', 'N'],
    ['a contract', 'C'],
  ] as const)('%s is waited for and is there after the open', async (_what, edit) => {
    const screen = await openScreen({ autosave: true });

    screen.addNode('first');
    const manifest = screen.disk.hold('writeText', '/project.json', 'temp');

    void screen.open().persistence.save();
    await arrive(manifest, 'project.json');

    if (edit === 'N') {
      screen.addNode('N');
    } else {
      screen.addContract('C');
    }

    const repeat = screen.disk.hold(
      'writeText',
      edit === 'N' ? '/x.json' : '/x.contracts.json',
      'temp',
    );
    const open = screen.closeAndOpen();

    manifest.release();
    await arrive(repeat, 'the repeated write');
    await calm();
    expect({ opened: open.settled(), stolen: screen.disk.stolen }).toEqual(nothingYet);

    repeat.release();
    const project = ok(await open.end());

    expect(project.manifest).toEqual(await screen.files.manifest());
    const read = await readBack(screen.disk, project);

    expect(edit === 'N' ? read.nodes : read.contracts).toContain(edit);
    expect(edit === 'N' ? await screen.files.nodes() : await screen.files.contracts()).toContain(
      edit,
    );
  });
});

describe('the parts of the final save fail apart', () => {
  it.each([
    ['the schema file', { schema: false, contracts: true }],
    ['the contracts file', { schema: true, contracts: false }],
    ['project.json after the contracts', { schema: true, contracts: true }],
    ['the schema file and the contracts file', { schema: false, contracts: false }],
  ] as const)('%s', async (what, lands) => {
    const screen = await openScreen({ autosave: true });

    screen.addNode('N');
    screen.addContract('C');

    failWrites(screen.disk, what);

    const attempt = screen.disk.hold('writeText', '/x.contracts.json');
    const open = screen.closeAndOpen();

    await arrive(attempt, 'the attempt to write the contracts');
    await calm();
    expect(open.settled(), 'the open ends before the attempt').toBe(false);

    attempt.release();
    const project = ok(await open.end());

    expect(await readBack(screen.disk, project)).toEqual({
      nodes: lands.schema ? ['Of s_x', 'Billing', 'N'] : ['Of s_x', 'Billing'],
      from: 'n_1',
      contracts: lands.contracts ? ['c_1', 'C'] : ['c_1'],
    });
    expect(project.manifest).toEqual(await screen.files.manifest());
    expect(await screen.files.temps()).toEqual([]);
    // What the application asks of a screen that has gone, to show the window about the unsaved changes
    await watch(screen.session.unsavedWork.flush(), 'flush').end();
    expect(screen.session.unsavedWork.hasUnsavedChanges()).toBe(true);

    const failedFile = () => {
      if (what.startsWith('project.json')) {
        return 'project.json';
      }

      if (what.endsWith('the contracts file')) {
        return 'x.contracts.json';
      }

      return 'x.json';
    };

    const failed = failedFile();

    expect(screen.session.unsavedWork.lastError()).toMatchObject({
      projectError: { code: 'io', path: expect.stringMatching(new RegExp(`/${failed}$`)) },
    });
    expect(reported).toHaveBeenCalledTimes(1);
  });
});

describe('the screen closed in the middle of an operation: nobody waits for himself', () => {
  it('the open X is being deleted', async () => {
    const screen = await openScreen({ autosave: true });
    const held = screen.disk.hold('writeText', '/project.json', 'temp');
    const removing = watch(screen.session.remove(CONTRACTS_PATH_X.id), 'the deletion');

    await arrive(held, 'project.json');
    const open = screen.closeAndOpen();

    await calm();
    expect(open.settled()).toBe(false);
    held.release();
    expect(await removing.end()).toEqual({ ok: true });
    const project = ok(await open.end());

    expect(project.manifest.schemas.map((entry) => entry.id)).toEqual([CONTRACTS_PATH_Y.id]);
    expect(await screen.files.names('schemas')).toEqual(['y.contracts.json', 'y.json']);
  });

  it('from X with N to Y', async () => {
    const screen = await openScreen({ autosave: true });

    screen.addNode('N');
    const held = screen.disk.hold('writeText', '/x.json', 'temp');

    screen.session.select(CONTRACTS_PATH_Y.id);
    await arrive(held, 'x.json');
    const open = screen.closeAndOpen();

    await calm();
    expect(open.settled()).toBe(false);
    held.release();
    const project = ok(await open.end());

    await watch(screen.session.unsavedWork.flush(), 'the way to Y').end();
    expect(screen.session.getSnapshot()).toMatchObject({
      isBusy: false,
      session: { schemaId: CONTRACTS_PATH_Y.id },
    });
    expect((await readBack(screen.disk, project)).nodes).toContain('N');
  });
});

it('the creation of Z began after the screen had gone', async () => {
  const screen = await openScreen({ autosave: true });

  screen.addNode('N');
  const heldX = screen.disk.hold('writeText', '/x.json', 'temp');
  // Only the open lists the folder of P: its cleanup stands until Z has had its turn
  const cleanup = screen.disk.hold('list', (path) => path === DIR);
  const held = screen.disk.hold('writeText', '/z.json', 'temp');
  const creating = watch(screen.session.create('Z'), 'the creation');

  await arrive(heldX, 'x.json');
  const open = screen.closeAndOpen();

  heldX.release();
  await calm();
  cleanup.release();
  await arrive(held, 'z.json');
  await calm();
  expect(screen.disk.stolen).toEqual([]);
  held.release();
  expect(await creating.end()).toEqual({ ok: true });
  expect(screen.disk.stolen).toEqual([]);
  ok(await open.end());
  const { schemas } = await screen.files.manifest();

  expect(schemas.map((entry) => [entry.name, entry.file])).toEqual([
    ['X', CONTRACTS_PATH_X.file],
    ['Y', CONTRACTS_PATH_Y.file],
    ['Z', 'schemas/z.json'],
  ]);
  expect(await screen.files.json('schemas/z.json')).toMatchObject({ name: 'Z' });
  expect(await screen.files.nodes()).toContain('N');
});

describe('the screen closes twice, or before the schema is loaded', () => {
  const NEXT_OPEN = [`readText ${DIR}/project.json`, `list ${DIR}`, `list ${DIR}/schemas`];

  it('X has N: it is written once', async () => {
    const screen = await openScreen({ autosave: true });

    screen.addNode('N');
    screen.session.dispose();
    const project = ok(await screen.closeAndOpen().end());

    expect(screen.disk.writesOf('/x.json')).toBe(1);
    expect((await readBack(screen.disk, project)).nodes).toContain('N');
    screen.disk.log.length = 0;
    const next = screen.reopen();

    // In a bounded number of turns: a mark that never ends would hold it
    await calm();
    expect(next.settled()).toBe(true);
    expect(screen.disk.log.map((call) => `${call.op} ${call.path}`)).toEqual(NEXT_OPEN);
  });

  it('the schema is still loading: nothing is written', async () => {
    const disk = new TempDisk();

    await putProject(disk.inner, DIR);
    const initial = ok(await openProject(disk, DIR));
    const loading = disk.hold('readText', '/x.json');
    const session = createProjectSession({
      storage: disk,
      initial,
      isAutosaveOn: () => true,
      onLeave: () => undefined,
    });

    session.start();
    await arrive(loading, 'x.json');
    expect(session.getSnapshot().session).toBeNull();
    session.dispose();
    session.dispose();
    ok(await watch(openProject(disk, DIR), 'opened').end());
    loading.release();
    await calm();
    expect(disk.writes()).toBe(0);
    disk.log.length = 0;
    const next = watch(openProject(disk, DIR), 'opened again');

    await calm();
    expect(next.settled()).toBe(true);
    expect(disk.log.map((call) => `${call.op} ${call.path}`)).toEqual(NEXT_OPEN);
  });
});

it('autosave is off and nothing was being written: no write, the files are byte for byte the same', async () => {
  const screen = await openScreen({ autosave: false });
  const before = await screen.files.all();

  screen.addNode('N');
  screen.addContract('C');
  const project = ok(await screen.closeAndOpen().end());

  await calm();
  expect(screen.disk.writes()).toBe(0);
  expect(await screen.files.all()).toEqual(before);
  expect(await readBack(screen.disk, project)).toMatchObject({
    nodes: ['Of s_x', 'Billing'],
    contracts: ['c_1'],
  });
});

it("the screen fell during a manual save: that save's contracts are awaited, no new save begins", async () => {
  const screen = await openScreen({ autosave: false });

  screen.addNode('N');
  screen.addContract('C');
  const schema = screen.disk.hold('writeText', '/x.json', 'temp');
  const contracts = screen.disk.hold('writeText', '/x.contracts.json', 'temp');

  void screen.open().persistence.save();
  await arrive(schema, 'x.json');
  screen.addNode('N2');
  const open = screen.closeAndOpen();

  schema.release();
  await arrive(contracts, 'x.contracts.json');
  await calm();
  expect({ opened: open.settled(), stolen: screen.disk.stolen }).toEqual(nothingYet);
  contracts.release();
  const project = ok(await open.end());

  expect(await readBack(screen.disk, project)).toEqual({
    nodes: ['Of s_x', 'Billing', 'N'],
    from: 'n_1',
    contracts: ['c_1', 'C'],
  });
  await calm();
  expect(screen.disk.writesOf('/x.json')).toBe(1);
  expect(await screen.files.nodes()).not.toContain('N2');
});

it('the final save of A hangs: B opens and is cleaned, A opens only after its save', async () => {
  const otherFolder = '/projects/b';
  const screen = await openScreen({ autosave: true });

  await putProject(screen.disk.inner, otherFolder, 'p_b');
  await screen.disk.inner.writeText(`${otherFolder}/schemas/.x.json.k1b.tmp`, 'left');
  screen.addNode('N');
  screen.addContract('C');
  const held = screen.disk.hold('writeText', '/x.contracts.json', 'temp');

  screen.session.dispose();
  const otherOpening = watch(openProject(screen.disk, otherFolder), 'B');
  const sameOpening = watch(openProject(screen.disk, DIR), 'A');

  await arrive(held, 'x.contracts.json of A');
  const secondProject = ok(await otherOpening.end());

  expect(ok(await loadSchema(screen.disk, secondProject, CONTRACTS_PATH_X.id)).name).toBe('X');
  expect(await screen.disk.inner.exists(`${otherFolder}/schemas/.x.json.k1b.tmp`)).toBe(false);
  await calm();
  expect(sameOpening.settled()).toBe(false);
  held.release();
  const firstProject = ok(await sameOpening.end());

  expect(await readBack(screen.disk, firstProject)).toMatchObject({ contracts: ['c_1', 'C'] });
  expect(screen.disk.stolen).toEqual([]);
});
