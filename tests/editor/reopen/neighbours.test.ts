// @vitest-environment node
// SSD-805 (tester): the rules next to the reopening that must hold with it: a second screen of the project (FR-2),
// another spelling of the folder, a stamp that never lands (SSD-828), a schema that another window deleted or replaced
// (SSD-789, SSD-829), the root of project.json (SSD-860). Expectations come from those tickets and from FR-1…FR-5.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openProject } from '../../../src/storage/projects';
import { DIR, X, Y, arrive, calm, ok, openScreen, readBack, text, watch } from './support';

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('the schema the first screen still creates outlives the writes of the second one', async () => {
  const s = await openScreen({ autosave: true });

  s.addNode('N');
  const x = s.disk.hold('writeText', '/x.json', 'temp');
  const z = s.disk.hold('writeText', '/z.json', 'temp');
  const creating = watch(s.session.create('Z'), 'the creation');

  await arrive(x, 'x.json');
  s.session.dispose();
  const second = openScreen({ autosave: true, disk: s.disk });

  x.release();
  await arrive(z, 'z.json');
  await calm();
  z.release();
  const two = await second;

  two.addNode('M');
  two.addContract('D');
  const renaming = watch(two.session.rename(Y.id, 'Y2'), 'the renaming');

  await watch(two.open().persistence.save(), 'the save of the second screen').end();
  expect(await renaming.end()).toEqual({ ok: true });
  expect(await creating.end()).toEqual({ ok: true });
  expect(two.open().persistence.status).toBe('saved');
  expect(s.disk.stolen).toEqual([]);
  expect((await s.files.manifest()).schemas.map((e) => e.name).sort()).toEqual(['X', 'Y2', 'Z']);
  expect(await s.files.nodes()).toEqual(['Of s_x', 'Billing', 'N', 'M']);
  expect(await s.files.contracts()).toEqual(['c_1', 'D']);
});

it('an open stands at its cleanup while the screen saves the contracts: no temporary file is deleted', async () => {
  const s = await openScreen({ autosave: true });
  const cleanup = s.disk.hold('list', (path) => path === `${DIR}/schemas`);
  const late = s.reopen();

  s.addContract('D');
  const contracts = s.disk.hold('writeText', '/x.contracts.json', 'temp');
  const saving = watch(s.open().persistence.save(), 'the save');

  await calm();
  expect(cleanup.reached()).toBe(true);
  cleanup.release();
  await arrive(contracts, 'x.contracts.json');
  await calm();
  contracts.release();
  await saving.end();
  ok(await late.end());
  expect(s.open().persistence.lastError).toBeNull();
  expect(s.disk.stolen).toEqual([]);
  expect(await s.files.contracts()).toEqual(['c_1', 'D']);
});

describe('another spelling of the same folder', () => {
  it.each([
    ['/projects/p', '/projects//p/'],
    ['/projects//p/', '/projects/p'],
  ])('the screen of %s, the open of %s', async (dir, other) => {
    const s = await openScreen({ autosave: true, dir });

    s.addNode('N');
    s.addContract('C');
    const schema = s.disk.hold('writeText', '/x.json', 'temp');
    const contracts = s.disk.hold('writeText', '/x.contracts.json', 'temp');

    s.session.dispose();
    const open = watch(openProject(s.disk, other), 'opened');

    await arrive(schema, 'x.json');
    schema.release();
    await arrive(contracts, 'x.contracts.json');
    await calm();
    expect({ opened: open.settled(), stolen: s.disk.stolen }).toEqual({
      opened: false,
      stolen: [],
    });
    contracts.release();
    expect((await readBack(s.disk, ok(await open.end()))).contracts).toEqual(['c_1', 'C']);
  });
});

it('SSD-828 the files are written and project.json never is: the open ends, nothing is repeated for the closed screen', async () => {
  const s = await openScreen({ autosave: true });

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  s.addNode('N');
  s.addContract('C');
  s.disk.failOn('writeText', '/project.json');
  const project = ok(await s.closeAndOpen().end());

  expect(await readBack(s.disk, project)).toMatchObject({
    nodes: ['Of s_x', 'Billing', 'N'],
    contracts: ['c_1', 'C'],
  });
  expect(s.session.unsavedWork.hasUnsavedChanges()).toBe(true);
  const writes = s.disk.writes();

  await vi.advanceTimersByTimeAsync(120_000);
  await calm();
  expect(s.disk.writes()).toBe(writes);
  s.disk.mend();
  ok(await s.reopen().end());
});

describe('another window changed the project before the final save', () => {
  it('SSD-789 it deleted X: the edits come back as a schema named X, and the open shows it', async () => {
    const s = await openScreen({ autosave: true });

    s.addNode('N');
    s.addContract('C');
    const { inner } = s.disk;
    const root = await s.files.manifest();

    await inner.writeText(
      `${DIR}/project.json`,
      text({ ...root, schemas: root.schemas.filter((e) => e.id !== X.id) }),
    );
    await inner.remove(`${DIR}/${X.file}`);
    await inner.remove(`${DIR}/${X.contracts}`);
    const contracts = s.disk.hold('writeText', '.contracts.json', 'temp');
    const open = s.closeAndOpen();

    await arrive(contracts, 'the contracts file');
    await calm();
    expect({ opened: open.settled(), stolen: s.disk.stolen }).toEqual({
      opened: false,
      stolen: [],
    });
    contracts.release();
    const project = ok(await open.end());

    expect(project.manifest.schemas.map((e) => e.name).sort()).toEqual(['X', 'Y']);
    expect(await readBack(s.disk, project)).toMatchObject({
      nodes: ['Of s_x', 'Billing', 'N'],
      contracts: ['c_1', 'C'],
    });
  });

  it('SSD-829 the file of X holds another schema: it is not touched, the open ends, the edits are told of', async () => {
    const s = await openScreen({ autosave: true });

    s.addNode('N');
    s.addContract('C');
    const foreign = text({ ...((await s.files.json(X.file)) as object), id: 's_other' });

    await s.disk.inner.writeText(`${DIR}/${X.file}`, foreign);
    const contracts = (await s.files.all())[X.contracts];

    ok(await s.closeAndOpen().end());
    expect((await s.files.all())[X.file]).toBe(foreign);
    expect((await s.files.all())[X.contracts]).toBe(contracts);
    expect(s.session.unsavedWork.hasUnsavedChanges()).toBe(true);
    expect(s.session.unsavedWork.lastError()).not.toBeNull();
  });

  it('SSD-860 the root was changed: the open between the file and its stamp gives a whole pair', async () => {
    const s = await openScreen({ autosave: true });

    s.addNode('N');
    s.addContract('C');
    const root = await s.files.manifest();

    await s.disk.inner.writeText(
      `${DIR}/project.json`,
      text({ ...root, name: 'P2', note: 'kept' }),
    );
    const file = s.disk.hold('writeText', '/x.contracts.json', 'temp');

    s.session.dispose();
    await arrive(file, 'x.contracts.json');
    const stamp = s.disk.hold('writeText', '/project.json', 'temp');

    file.release();
    await arrive(stamp, 'the stamp of the contracts');
    const open = s.reopen();

    await calm();
    expect({ opened: open.settled(), stolen: s.disk.stolen }).toEqual({
      opened: false,
      stolen: [],
    });
    stamp.release();
    const project = ok(await open.end());

    expect(project.manifest).toEqual(await s.files.manifest());
    expect(project.manifest).toMatchObject({ name: 'P2', note: 'kept' });
    expect((await readBack(s.disk, project)).contracts).toEqual(['c_1', 'C']);
  });
});
