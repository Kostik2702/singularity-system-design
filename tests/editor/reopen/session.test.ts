// @vitest-environment node
// SSD-805 (tester): the screen has closed, the project is opened in the same task (scenarios S-1…S-3, S-6…S-8, S-11…S-13).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { loadSchema, openProject } from '../../../src/storage/projects';
import {
  DIR,
  TempDisk,
  X,
  Y,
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
afterEach(() => void vi.restoreAllMocks());

/** What the disk showed at the moment the open ended, and what was stolen from the writes by then. */
const nothingYet = { opened: false, stolen: [] };

describe('S-1 the open waits for both parts of the final save', () => {
  it.each([
    ['N and C apart', 'x.json', 'x.contracts.json'],
    ['a reversal, one step over both parts', 'x.contracts.json', 'x.json'],
  ] as const)('%s: first %s, then %s', async (edits, first, second) => {
    const s = await openScreen({ autosave: true });

    if (edits === 'N and C apart') {
      s.addNode('N');
      s.addContract('C');
    } else {
      s.reverse();
    }

    const one = s.disk.hold('writeText', `/${first}`, 'temp');
    const two = s.disk.hold('writeText', `/${second}`, 'temp');
    const open = s.closeAndOpen();

    await arrive(one, first);
    await calm();
    expect({ opened: open.settled(), stolen: s.disk.stolen }).toEqual(nothingYet);

    one.release();
    await arrive(two, second);
    await calm();
    expect({ opened: open.settled(), stolen: s.disk.stolen }).toEqual(nothingYet);

    two.release();
    const project = ok(await open.end());
    const order = s.disk.events;

    expect(order.slice(0, order.indexOf('opened') + 1)).toEqual([
      `written ${first}`,
      'written project.json',
      `written ${second}`,
      'written project.json',
      'opened',
    ]);
    expect(s.disk.stolen).toEqual([]);
    expect(project.manifest).toEqual(await s.files.manifest());
    expect(await readBack(s.disk, project)).toEqual(
      edits === 'N and C apart'
        ? { nodes: ['Of s_x', 'Billing', 'N'], from: 'n_1', contracts: ['c_1', 'C'] }
        : { nodes: ['Of s_x', 'Billing'], from: 'n_2', contracts: ['c_1'] },
    );
    const doc = (await s.files.json(X.contracts)) as {
      edges: { e_1: { responsibility: object }[] };
    };

    // the sides of the edge changed places, so what the sender answers for is now what the receiver does
    expect(doc.edges.e_1[0]!.responsibility).toEqual(
      edits === 'N and C apart' ? { from: 'A' } : { to: 'A' },
    );
    expect(reported).not.toHaveBeenCalled();
  });
});

describe('S-2 an edit made while an earlier write ran', () => {
  it.each(['N', 'C'] as const)('%s is waited for and is there after the open', async (edit) => {
    const s = await openScreen({ autosave: true });

    s.addNode('first');
    const manifest = s.disk.hold('writeText', '/project.json', 'temp');

    void s.open().persistence.save();
    await arrive(manifest, 'project.json');

    if (edit === 'N') {
      s.addNode('N');
    } else {
      s.addContract('C');
    }

    const repeat = s.disk.hold('writeText', edit === 'N' ? '/x.json' : '/x.contracts.json', 'temp');
    const open = s.closeAndOpen();

    manifest.release();
    await arrive(repeat, 'the repeated write');
    await calm();
    expect({ opened: open.settled(), stolen: s.disk.stolen }).toEqual(nothingYet);

    repeat.release();
    const project = ok(await open.end());

    expect(project.manifest).toEqual(await s.files.manifest());
    const read = await readBack(s.disk, project);

    expect(edit === 'N' ? read.nodes : read.contracts).toContain(edit);
    expect(edit === 'N' ? await s.files.nodes() : await s.files.contracts()).toContain(edit);
  });
});

describe('S-3 the parts of the final save fail apart', () => {
  it.each([
    ['the schema file', { schema: false, contracts: true }],
    ['the contracts file', { schema: true, contracts: false }],
    ['project.json after the contracts', { schema: true, contracts: true }],
    ['the schema file and the contracts file', { schema: false, contracts: false }],
  ] as const)('%s', async (what, lands) => {
    const s = await openScreen({ autosave: true });

    s.addNode('N');
    s.addContract('C');

    if (what.startsWith('the schema file')) {
      s.disk.failOn('writeText', '/x.json', 1);
    }

    if (what.endsWith('the contracts file')) {
      s.disk.failOn('writeText', '/x.contracts.json', 1);
    }

    if (what.startsWith('project.json')) {
      s.disk.failOn('writeText', (path) => {
        const last = s.disk.events.filter((e) => e !== 'written project.json').at(-1);

        return path.endsWith('/project.json') && last === 'written x.contracts.json';
      });
    }

    const attempt = s.disk.hold('writeText', '/x.contracts.json');
    const open = s.closeAndOpen();

    await arrive(attempt, 'the attempt to write the contracts');
    await calm();
    expect(open.settled(), 'the open ends before the attempt').toBe(false);

    attempt.release();
    const project = ok(await open.end());

    expect(await readBack(s.disk, project)).toEqual({
      nodes: lands.schema ? ['Of s_x', 'Billing', 'N'] : ['Of s_x', 'Billing'],
      from: 'n_1',
      contracts: lands.contracts ? ['c_1', 'C'] : ['c_1'],
    });
    expect(project.manifest).toEqual(await s.files.manifest());
    expect(await s.files.temps()).toEqual([]);
    // what the application asks of a screen that has gone, to show the window about the unsaved changes
    await watch(s.session.unsavedWork.flush(), 'flush').end();
    expect(s.session.unsavedWork.hasUnsavedChanges()).toBe(true);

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

    expect(s.session.unsavedWork.lastError()).toMatchObject({
      projectError: { code: 'io', path: expect.stringMatching(new RegExp(`/${failed}$`)) },
    });
    expect(reported).toHaveBeenCalledTimes(1);
  });
});

describe('S-6 the screen closed in the middle of an operation: nobody waits for himself', () => {
  it('the open X is being deleted', async () => {
    const s = await openScreen({ autosave: true });
    const held = s.disk.hold('writeText', '/project.json', 'temp');
    const removing = watch(s.session.remove(X.id), 'the deletion');

    await arrive(held, 'project.json');
    const open = s.closeAndOpen();

    await calm();
    expect(open.settled()).toBe(false);
    held.release();
    expect(await removing.end()).toEqual({ ok: true });
    const project = ok(await open.end());

    expect(project.manifest.schemas.map((e) => e.id)).toEqual([Y.id]);
    expect(await s.files.names('schemas')).toEqual(['y.contracts.json', 'y.json']);
  });

  it('from X with N to Y', async () => {
    const s = await openScreen({ autosave: true });

    s.addNode('N');
    const held = s.disk.hold('writeText', '/x.json', 'temp');

    s.session.select(Y.id);
    await arrive(held, 'x.json');
    const open = s.closeAndOpen();

    await calm();
    expect(open.settled()).toBe(false);
    held.release();
    const project = ok(await open.end());

    await watch(s.session.unsavedWork.flush(), 'the way to Y').end();
    expect(s.session.getSnapshot()).toMatchObject({ busy: false, session: { schemaId: Y.id } });
    expect((await readBack(s.disk, project)).nodes).toContain('N');
  });
});

it('S-7 the creation of Z began after the screen had gone', async () => {
  const s = await openScreen({ autosave: true });

  s.addNode('N');
  const x = s.disk.hold('writeText', '/x.json', 'temp');
  // only the open lists the folder of P: its cleanup stands until Z has had its turn
  const cleanup = s.disk.hold('list', (path) => path === DIR);
  const z = s.disk.hold('writeText', '/z.json', 'temp');
  const creating = watch(s.session.create('Z'), 'the creation');

  await arrive(x, 'x.json');
  const open = s.closeAndOpen();

  x.release();
  await calm();
  cleanup.release();
  await arrive(z, 'z.json');
  await calm();
  expect(s.disk.stolen).toEqual([]);
  z.release();
  expect(await creating.end()).toEqual({ ok: true });
  expect(s.disk.stolen).toEqual([]);
  ok(await open.end());
  const { schemas } = await s.files.manifest();

  expect(schemas.map((e) => [e.name, e.file])).toEqual([
    ['X', X.file],
    ['Y', Y.file],
    ['Z', 'schemas/z.json'],
  ]);
  expect(await s.files.json('schemas/z.json')).toMatchObject({ name: 'Z' });
  expect(await s.files.nodes()).toContain('N');
});

describe('S-8 the screen closes twice, or before the schema is loaded', () => {
  const NEXT_OPEN = [`readText ${DIR}/project.json`, `list ${DIR}`, `list ${DIR}/schemas`];

  it('X has N: it is written once', async () => {
    const s = await openScreen({ autosave: true });

    s.addNode('N');
    s.session.dispose();
    const project = ok(await s.closeAndOpen().end());

    expect(s.disk.writesOf('/x.json')).toBe(1);
    expect((await readBack(s.disk, project)).nodes).toContain('N');
    s.disk.log.length = 0;
    const next = s.reopen();

    // in a bounded number of turns: a mark that never ends would hold it
    await calm();
    expect(next.settled()).toBe(true);
    expect(s.disk.log.map((c) => `${c.op} ${c.path}`)).toEqual(NEXT_OPEN);
  });

  it('the schema is still loading: nothing is written', async () => {
    const disk = new TempDisk();

    await putProject(disk.inner, DIR);
    const initial = ok(await openProject(disk, DIR));
    const loading = disk.hold('readText', '/x.json');
    const session = createProjectSession({
      storage: disk,
      initial,
      getAutosave: () => true,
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
    expect(disk.log.map((c) => `${c.op} ${c.path}`)).toEqual(NEXT_OPEN);
  });
});

it('S-11 autosave is off and nothing was being written: no write, the files are byte for byte the same', async () => {
  const s = await openScreen({ autosave: false });
  const before = await s.files.all();

  s.addNode('N');
  s.addContract('C');
  const project = ok(await s.closeAndOpen().end());

  await calm();
  expect(s.disk.writes()).toBe(0);
  expect(await s.files.all()).toEqual(before);
  expect(await readBack(s.disk, project)).toMatchObject({
    nodes: ['Of s_x', 'Billing'],
    contracts: ['c_1'],
  });
});

it('S-12 the screen fell during a manual save: the contracts of that save are waited for, no new save begins', async () => {
  const s = await openScreen({ autosave: false });

  s.addNode('N');
  s.addContract('C');
  const schema = s.disk.hold('writeText', '/x.json', 'temp');
  const contracts = s.disk.hold('writeText', '/x.contracts.json', 'temp');

  void s.open().persistence.save();
  await arrive(schema, 'x.json');
  s.addNode('N2');
  const open = s.closeAndOpen();

  schema.release();
  await arrive(contracts, 'x.contracts.json');
  await calm();
  expect({ opened: open.settled(), stolen: s.disk.stolen }).toEqual(nothingYet);
  contracts.release();
  const project = ok(await open.end());

  expect(await readBack(s.disk, project)).toEqual({
    nodes: ['Of s_x', 'Billing', 'N'],
    from: 'n_1',
    contracts: ['c_1', 'C'],
  });
  await calm();
  expect(s.disk.writesOf('/x.json')).toBe(1);
  expect(await s.files.nodes()).not.toContain('N2');
});

it('S-13 the final save of A hangs: B opens and is cleaned, A opens only after its save', async () => {
  const B = '/projects/b';
  const s = await openScreen({ autosave: true });

  await putProject(s.disk.inner, B, 'p_b');
  await s.disk.inner.writeText(`${B}/schemas/.x.json.k1b.tmp`, 'left');
  s.addNode('N');
  s.addContract('C');
  const held = s.disk.hold('writeText', '/x.contracts.json', 'temp');

  s.session.dispose();
  const openB = watch(openProject(s.disk, B), 'B');
  const openA = watch(openProject(s.disk, DIR), 'A');

  await arrive(held, 'x.contracts.json of A');
  const b = ok(await openB.end());

  expect(ok(await loadSchema(s.disk, b, X.id)).name).toBe('X');
  expect(await s.disk.inner.exists(`${B}/schemas/.x.json.k1b.tmp`)).toBe(false);
  await calm();
  expect(openA.settled()).toBe(false);
  held.release();
  const a = ok(await openA.end());

  expect(await readBack(s.disk, a)).toMatchObject({ contracts: ['c_1', 'C'] });
  expect(s.disk.stolen).toEqual([]);
});
