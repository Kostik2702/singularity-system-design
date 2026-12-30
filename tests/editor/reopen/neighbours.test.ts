// @vitest-environment node
// SSD-805 (tester): the rules next to the reopening that must hold with it: a second screen of the project (FR-2),
// another spelling of the folder, a stamp that never lands (SSD-828), a schema that another window deleted or replaced
// (SSD-789, SSD-829), the root of project.json (SSD-860). Expectations come from those tickets and from FR-1…FR-5.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openProject } from '@/storage/projects';
import {
  DIR,
  CONTRACTS_PATH_X,
  CONTRACTS_PATH_Y,
  arrive,
  calm,
  ok,
  openScreen,
  readBack,
  toJsonText,
  watch,
} from './support';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('the schema the first screen still creates outlives the writes of the second one', async () => {
  const screen = await openScreen({ autosave: true });

  screen.addNode('N');
  const heldX = screen.disk.hold('writeText', '/x.json', 'temp');
  const held = screen.disk.hold('writeText', '/z.json', 'temp');
  const creating = watch(screen.session.create('Z'), 'the creation');

  await arrive(heldX, 'x.json');
  screen.session.dispose();
  const second = openScreen({ autosave: true, disk: screen.disk });

  heldX.release();
  await arrive(held, 'z.json');
  await calm();
  held.release();
  const two = await second;

  two.addNode('M');
  two.addContract('D');
  const renaming = watch(two.session.rename(CONTRACTS_PATH_Y.id, 'Y2'), 'the renaming');

  await watch(two.open().persistence.save(), 'the save of the second screen').end();
  expect(await renaming.end()).toEqual({ ok: true });
  expect(await creating.end()).toEqual({ ok: true });
  expect(two.open().persistence.status).toBe('saved');
  expect(screen.disk.stolen).toEqual([]);
  expect((await screen.files.manifest()).schemas.map((entry) => entry.name).sort()).toEqual([
    'X',
    'Y2',
    'Z',
  ]);
  expect(await screen.files.nodes()).toEqual(['Of s_x', 'Billing', 'N', 'M']);
  expect(await screen.files.contracts()).toEqual(['c_1', 'D']);
});

it('an open stands at its cleanup while the screen saves the contracts: no temporary file is deleted', async () => {
  const screen = await openScreen({ autosave: true });
  const cleanup = screen.disk.hold('list', (path) => path === `${DIR}/schemas`);
  const late = screen.reopen();

  screen.addContract('D');
  const contracts = screen.disk.hold('writeText', '/x.contracts.json', 'temp');
  const saving = watch(screen.open().persistence.save(), 'the save');

  await calm();
  expect(cleanup.reached()).toBe(true);
  cleanup.release();
  await arrive(contracts, 'x.contracts.json');
  await calm();
  contracts.release();
  await saving.end();
  ok(await late.end());
  expect(screen.open().persistence.lastError).toBeNull();
  expect(screen.disk.stolen).toEqual([]);
  expect(await screen.files.contracts()).toEqual(['c_1', 'D']);
});

describe('another spelling of the same folder', () => {
  it.each([
    ['/projects/p', '/projects//p/'],
    ['/projects//p/', '/projects/p'],
  ])('the screen of %s, the open of %s', async (dir, other) => {
    const screen = await openScreen({ autosave: true, dir });

    screen.addNode('N');
    screen.addContract('C');
    const schema = screen.disk.hold('writeText', '/x.json', 'temp');
    const contracts = screen.disk.hold('writeText', '/x.contracts.json', 'temp');

    screen.session.dispose();
    const open = watch(openProject(screen.disk, other), 'opened');

    await arrive(schema, 'x.json');
    schema.release();
    await arrive(contracts, 'x.contracts.json');
    await calm();
    expect({ opened: open.settled(), stolen: screen.disk.stolen }).toEqual({
      opened: false,
      stolen: [],
    });
    contracts.release();
    expect((await readBack(screen.disk, ok(await open.end()))).contracts).toEqual(['c_1', 'C']);
  });
});

it('SSD-828 the files are written and project.json never is: the open ends, nothing is repeated for the closed screen', async () => {
  const screen = await openScreen({ autosave: true });

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  screen.addNode('N');
  screen.addContract('C');
  screen.disk.failOn('writeText', '/project.json');
  const project = ok(await screen.closeAndOpen().end());

  expect(await readBack(screen.disk, project)).toMatchObject({
    nodes: ['Of s_x', 'Billing', 'N'],
    contracts: ['c_1', 'C'],
  });
  expect(screen.session.unsavedWork.hasUnsavedChanges()).toBe(true);
  const writes = screen.disk.writes();

  await vi.advanceTimersByTimeAsync(120_000);
  await calm();
  expect(screen.disk.writes()).toBe(writes);
  screen.disk.mend();
  ok(await screen.reopen().end());
});

describe('another window changed the project before the final save', () => {
  it('SSD-789 it deleted X: the edits come back as a schema named X, and the open shows it', async () => {
    const screen = await openScreen({ autosave: true });

    screen.addNode('N');
    screen.addContract('C');
    const { inner } = screen.disk;
    const root = await screen.files.manifest();

    await inner.writeText(
      `${DIR}/project.json`,
      toJsonText({
        ...root,
        schemas: root.schemas.filter((entry) => entry.id !== CONTRACTS_PATH_X.id),
      }),
    );
    await inner.remove(`${DIR}/${CONTRACTS_PATH_X.file}`);
    await inner.remove(`${DIR}/${CONTRACTS_PATH_X.contracts}`);
    const contracts = screen.disk.hold('writeText', '.contracts.json', 'temp');
    const open = screen.closeAndOpen();

    await arrive(contracts, 'the contracts file');
    await calm();
    expect({ opened: open.settled(), stolen: screen.disk.stolen }).toEqual({
      opened: false,
      stolen: [],
    });
    contracts.release();
    const project = ok(await open.end());

    expect(project.manifest.schemas.map((entry) => entry.name).sort()).toEqual(['X', 'Y']);
    expect(await readBack(screen.disk, project)).toMatchObject({
      nodes: ['Of s_x', 'Billing', 'N'],
      contracts: ['c_1', 'C'],
    });
  });

  it('SSD-829 the file of X holds another schema: it is not touched, the open ends, the edits are told of', async () => {
    const screen = await openScreen({ autosave: true });

    screen.addNode('N');
    screen.addContract('C');
    const foreign = toJsonText({
      ...((await screen.files.json(CONTRACTS_PATH_X.file)) as object),
      id: 's_other',
    });

    await screen.disk.inner.writeText(`${DIR}/${CONTRACTS_PATH_X.file}`, foreign);
    const contracts = (await screen.files.all())[CONTRACTS_PATH_X.contracts];

    ok(await screen.closeAndOpen().end());
    expect((await screen.files.all())[CONTRACTS_PATH_X.file]).toBe(foreign);
    expect((await screen.files.all())[CONTRACTS_PATH_X.contracts]).toBe(contracts);
    expect(screen.session.unsavedWork.hasUnsavedChanges()).toBe(true);
    expect(screen.session.unsavedWork.lastError()).not.toBeNull();
  });

  it('SSD-860 the root was changed: the open between the file and its stamp gives a whole pair', async () => {
    const screen = await openScreen({ autosave: true });

    screen.addNode('N');
    screen.addContract('C');
    const root = await screen.files.manifest();

    await screen.disk.inner.writeText(
      `${DIR}/project.json`,
      toJsonText({ ...root, name: 'P2', note: 'kept' }),
    );
    const file = screen.disk.hold('writeText', '/x.contracts.json', 'temp');

    screen.session.dispose();
    await arrive(file, 'x.contracts.json');
    const stamp = screen.disk.hold('writeText', '/project.json', 'temp');

    file.release();
    await arrive(stamp, 'the stamp of the contracts');
    const open = screen.reopen();

    await calm();
    expect({ opened: open.settled(), stolen: screen.disk.stolen }).toEqual({
      opened: false,
      stolen: [],
    });
    stamp.release();
    const project = ok(await open.end());

    expect(project.manifest).toEqual(await screen.files.manifest());
    expect(project.manifest).toMatchObject({ name: 'P2', note: 'kept' });
    expect((await readBack(screen.disk, project)).contracts).toEqual(['c_1', 'C']);
  });
});
