// @vitest-environment node
// Random actions that do not overlap, of windows and of another program. The files are checked after every action,
// without the application; a failing run is cut down.
import { describe, expect, it } from 'vitest';
import { memoryWorld, contractsOf, schemaOf, toJsonText } from './support';
import { SEED, WINDOW_ACTIONS, MORE_WINDOW_ACTIONS, OUTSIDE, INSIDE, ROOT } from './random/actions';
import { broken } from './random/checks';
import { explore } from './random/explore';

describe('random runs', () => {
  it('two windows, 200 runs of 20 actions', async () => {
    const stats = await explore(WINDOW_ACTIONS, { windows: 2, runs: 200, length: 20 });

    for (const kind of WINDOW_ACTIONS) {
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    }

    expect(stats.namesakes).toBeGreaterThanOrEqual(50);
  }, 60_000);

  it('three windows and another program, 300 runs of 30 actions', async () => {
    const stats = await explore([...MORE_WINDOW_ACTIONS, ...MORE_WINDOW_ACTIONS, ...OUTSIDE], {
      windows: 3,
      runs: 300,
      length: 30,
    });

    for (const kind of [...MORE_WINDOW_ACTIONS, ...OUTSIDE]) {
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    }

    expect(stats.lost).toBeGreaterThanOrEqual(1000);
  }, 120_000);

  it('another program in the middle of the operations of two windows, 300 runs of 20 actions', async () => {
    const middle = OUTSIDE.filter((kind) => kind !== 'drop the file');
    const stats = await explore(MORE_WINDOW_ACTIONS, {
      windows: 2,
      runs: 300,
      length: 20,
      seed: SEED,
      middle,
    });

    for (const kind of middle) {
      expect(stats.done.get(`mid ${kind}`), kind).toBeGreaterThanOrEqual(30);
    }

    expect(stats.repeats).toBeGreaterThanOrEqual(100);
  }, 120_000);

  it('another program changes what is inside the files, three windows, 300 runs of 30 actions', async () => {
    const outer = [...INSIDE, 'drop the entry', 'return the entry'] as const;
    const stats = await explore([...MORE_WINDOW_ACTIONS, ...MORE_WINDOW_ACTIONS, ...outer], {
      windows: 3,
      runs: 300,
      length: 30,
    });

    for (const kind of [...MORE_WINDOW_ACTIONS, ...outer]) {
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    }

    for (const code of ['schema_mismatch', 'newer_version', 'io']) {
      expect(stats.codes.get(code), code).toBeGreaterThanOrEqual(100);
    }
  }, 120_000);

  it('the same in the middle of the operations of two windows, 300 runs of 20 actions', async () => {
    const middle = ['swap the entries', 'move, a newer format'] as const;
    const stats = await explore([...MORE_WINDOW_ACTIONS, ...MORE_WINDOW_ACTIONS, 'put it right'], {
      windows: 2,
      runs: 300,
      length: 20,
      seed: SEED,
      middle,
    });

    for (const kind of middle) {
      expect(stats.done.get(`mid ${kind}`), kind).toBeGreaterThanOrEqual(100);
    }

    for (const code of ['schema_mismatch', 'newer_version']) {
      expect(stats.codes.get(code), code).toBeGreaterThanOrEqual(100);
    }
  }, 120_000);

  it('another program changes the root of project.json too, three windows, 300 runs of 30 actions', async () => {
    const stats = await explore(
      [...MORE_WINDOW_ACTIONS, ...MORE_WINDOW_ACTIONS, ...OUTSIDE, ...INSIDE, ROOT, ROOT, ROOT],
      { windows: 3, runs: 300, length: 30 },
    );

    for (const kind of [...MORE_WINDOW_ACTIONS, ROOT]) {
      expect(stats.done.get(kind), kind).toBeGreaterThanOrEqual(100);
    }

    expect(stats.staleRoots).toBeGreaterThanOrEqual(500);
  }, 120_000);

  it("the root of project.json changes too, in the middle of two windows' operations, 300 runs of 20 actions", async () => {
    const middle = [ROOT, 'move', 'drop the entry'] as const;
    const stats = await explore([...MORE_WINDOW_ACTIONS, ROOT], {
      windows: 2,
      runs: 300,
      length: 20,
      seed: SEED,
      middle,
    });

    for (const kind of middle) {
      expect(stats.done.get(`mid ${kind}`), kind).toBeGreaterThanOrEqual(100);
    }

    expect(stats.repeats).toBeGreaterThanOrEqual(100);
    expect(stats.staleRoots).toBeGreaterThanOrEqual(500);
  }, 120_000);
});

it.each([
  ['the sheet of a schema that is in no project', 'schemas/x.json', schemaOf('sch_alien', 'x')],
  ['its contracts', 'schemas/x.contracts.json', contractsOf('sch_alien')],
  ['its sheet under the contracts name', 'schemas/x.contracts.json', schemaOf('sch_alien', 'x')],
])('control: the check sees that a deletion took %s', async (_, file, content) => {
  const world = await memoryWorld();
  const one = await world.open();

  await world.put(file, toJsonText(content));
  const before = await world.snap();

  await world.edit((all) => all.filter((entry) => entry.id !== 'sch_x'));
  await world.remove('schemas/x.json');
  await world.remove('schemas/x.contracts.json');
  const did = { kind: 'delete' as const, target: 'sch_x', ok: true, mark: 'm', name: 'x' };
  const wrong = broken({ before, after: await world.snap(), did }, one, new Map());

  expect(wrong).toBe(`${file} of sch_alien is lost by "delete" of sch_x`);
});

it('control: the check sees a file that was overwritten, a doubled entry and an edit that is not there', async () => {
  const world = await memoryWorld();
  const one = await world.open();
  const before = await world.snap();
  const did = { kind: 'save' as const, target: 'sch_z', ok: true, mark: 'm', name: 'z' };
  const check = async () => broken({ before, after: await world.snap(), did }, one, new Map());

  expect(await check()).toBe('the accepted edit is not under the entry');
  await world.put('schemas/x.json', toJsonText(schemaOf('sch_x', 'x', 'other')));
  expect(await check()).toMatch(/x\.json of sch_x changed by "save"/);
  await world.put('schemas/x.contracts.json', toJsonText(contractsOf('sch_z')));
  await world.edit((all) => [...all, { id: 'sch_y', file: 'schemas/x.json', name: 'y' }]);
  expect(await check()).toMatch(/two entries of one file/);
});
