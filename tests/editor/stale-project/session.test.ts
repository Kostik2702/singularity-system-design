// @vitest-environment node
// A schema deleted in another window: saving after it, and "Start over" about the file the user was told of.
import { describe, expect, it, vi } from 'vitest';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  OF_Y,
  SCHEMA_X,
  SCHEMA_Z,
  markOf,
  namesake,
  ok,
  part,
  schemaOf,
} from '@tests/storage/stale-project/support';
import { backupCopies } from '@tests/storage/stale-project/observe';
import { swapSchemaFiles } from '@tests/storage/stale-project/edits';
import { waitUntil } from './stage';
import {
  settle,
  openScreen,
  type Screen,
  nodesIn,
  reversed,
  expectReversedOnDisk,
  quietly,
  CONTRACTS_PATH_A,
  retitle,
  CONTRACTS_PATH_X,
  inTheMiddle,
} from './session-window';

it('repeated saves make no more copies, also after window 2 deletes X once more', async () => {
  const screen = await openScreen({ autosave: true });
  const { world } = screen;
  const { idY } = await namesake(world);
  const before = await world.snap();
  const names = await world.names();

  for (const index of [1, 2, 3]) {
    screen.mark(`edit ${index}`, `n_e${index}`);
    await waitUntil(() => expect(screen.status()).toBe('saved'));
  }

  expect((await world.names()).filter((name) => !names.includes(name))).toEqual(['x-2.json']);
  expect(await nodesIn(world, 'schemas/x-2.json')).toEqual(
    expect.arrayContaining(['edit 1', 'edit 2', 'edit 3']),
  );

  const two = await world.open();

  ok(await two.drop(SCHEMA_X.id));
  expect(await world.has('schemas/x-2.json')).toBe(false);
  screen.mark('edit 4', 'n_e4');
  await waitUntil(() => expect(screen.status()).toBe('saved'));
  const places = await world.places();

  expect(places.filter(([id]) => id === SCHEMA_X.id)).toHaveLength(1);
  const holders = [];

  for (const file of (await world.names()).filter((name) => !name.includes('contracts'))) {
    const content = await world.get(`schemas/${file}`);

    if (JSON.parse(content).id === SCHEMA_X.id) {
      holders.push(`schemas/${file}`);
    }
  }

  expect(holders).toEqual([await world.fileOf(SCHEMA_X.id)]);
  expect(await nodesIn(world, holders[0]!)).toContain('edit 4');
  expect(part(await world.snap(), OF_Y)).toEqual(part(before, OF_Y));
  expect(await world.fileOf(idY)).toBe(SCHEMA_X.file);
  await world.healthy();
}, 20_000);

describe('the edit is not saved yet and X is left', () => {
  it.each<[string, (screen: Screen) => Promise<void>]>([
    [
      'to Z',
      async (screen) => {
        screen.session.select(SCHEMA_Z.id);
        await waitUntil(() => expect(screen.open().schemaId).toBe(SCHEMA_Z.id));
      },
    ],
    [
      'to the list of projects',
      async (screen) => {
        screen.session.leave();
        await waitUntil(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
      },
    ],
    [
      'with the window',
      async (screen) => {
        const asked = vi.fn();

        screen.guard.subscribe(() => screen.guard.getState().open && asked());
        const closing = screen.close();

        await closing.done;
        expect(closing.stopped()).toBe(false);
        expect(asked).not.toHaveBeenCalled();
      },
    ],
  ])('%s: no question, nothing is lost', async (_label, go) => {
    const screen = await openScreen({ autosave: true });
    const { idY } = await namesake(screen.world);
    const before = await screen.world.snap();

    screen.mark('late edit', 'n_late');
    expect(screen.status()).toBe('dirty');
    await go(screen);
    expect(screen.question()).toBeNull();
    expect(part(await screen.world.snap(), OF_Y)).toEqual(part(before, OF_Y));
    const project = await screen.world.healthy();

    expect(
      project.manifest.schemas
        .filter((entry) => entry.name === 'x')
        .map((entry) => entry.id)
        .sort(),
    ).toEqual([SCHEMA_X.id, idY].sort());
    expect(await nodesIn(screen.world, (await screen.world.fileOf(SCHEMA_X.id))!)).toContain(
      'late edit',
    );
  });
});

it('X is deleted in this window and its autosave comes late: X does not come back', async () => {
  const screen = await openScreen({ autosave: true });

  screen.mark('late edit', 'n_late');
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  // The deletion is under way: it waits before its write of project.json
  screen.storage.before({ op: 'writeText', ends: 'project.json', nth: 1 }, () => held);
  const removed = screen.session.remove(SCHEMA_X.id);

  await waitUntil(() => expect(screen.status()).toBe('saving')); // The timer of the autosave fired
  release();
  expect(await removed).toEqual({ ok: true });
  await settle();
  expect((await screen.world.places()).map(([id]) => id)).toEqual([SCHEMA_Z.id]);
  expect(screen.session.getSnapshot().project.manifest.schemas.map((entry) => entry.id)).toEqual([
    SCHEMA_Z.id,
  ]);
  expect(await screen.world.names()).toEqual(['z.contracts.json', 'z.json']);
  await screen.world.healthy();
});

it('the name another window gave to Z is not taken back', async () => {
  const screen = await openScreen({ autosave: false });

  ok(await (await screen.world.open()).rename(SCHEMA_Z.id, 'Новое имя'));
  screen.mark('edit of X', 'n_x');
  await screen.open().persistence.save();
  expect(screen.status()).toBe('saved');
  screen.session.select(SCHEMA_Z.id);
  await waitUntil(() => expect(screen.open().schemaId).toBe(SCHEMA_Z.id));
  screen.mark('edit of Z', 'n_z');
  await screen.open().persistence.save();
  expect(screen.status()).toBe('saved');
  expect((await screen.world.entries()).find((entry) => entry.id === SCHEMA_Z.id)?.name).toBe(
    'Новое имя',
  );
  expect(JSON.parse(await screen.world.get(SCHEMA_Z.file)).name).toBe('Новое имя');
  expect(await nodesIn(screen.world, SCHEMA_Z.file)).toContain('edit of Z');
});

describe('through the session: window 2 deletes X with its files when the file is already written', () => {
  const dropX = async (screen: Screen) => ok(await (await screen.world.open()).drop(SCHEMA_X.id));

  it.each([true, false])(
    'a save of the sheet (autosave %s): saved, no question',
    async (isAutosaveOn) => {
      const screen = await openScreen({ autosave: isAutosaveOn });

      inTheMiddle(screen, { side: 'after', file: SCHEMA_X.file }, () => dropX(screen));
      screen.mark('hours of work', 'n_edit');

      if (!isAutosaveOn) {
        await screen.open().persistence.save();
      }

      await waitUntil(() => expect(['saved', 'error']).toContain(screen.status()));
      expect(screen.status()).toBe('saved');
      screen.session.leave();
      await waitUntil(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
      expect(screen.question()).toBeNull();
      expect(
        (await screen.world.entries()).find((entry) => entry.id === SCHEMA_X.id),
      ).toMatchObject({
        file: SCHEMA_X.file,
        name: 'x',
      });
      expect(await screen.world.has(SCHEMA_X.file)).toBe(true);
      expect(await nodesIn(screen.world, SCHEMA_X.file)).toContain('hours of work');
      await screen.world.healthy();
    },
  );

  it('a rename: refused, the window keeps the name, the next save brings X back', async () => {
    const screen = await openScreen({ autosave: false });

    inTheMiddle(screen, { side: 'after', file: SCHEMA_X.file }, () => dropX(screen));
    expect(await screen.session.rename(SCHEMA_X.id, 'New')).toMatchObject({ ok: false });
    expect(await screen.world.places()).toEqual([[SCHEMA_Z.id, SCHEMA_Z.file]]);
    expect(await screen.world.names()).toEqual(['z.contracts.json', 'z.json']);
    screen.mark('edit', 'n_edit');
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect((await screen.world.entries()).find((entry) => entry.id === SCHEMA_X.id)).toMatchObject({
      name: 'x',
    });
    expect(await nodesIn(screen.world, SCHEMA_X.file)).toContain('edit');
    await screen.world.healthy();
  });

  it.each(['leave', 'close'] as const)(
    'an edit of the contracts: saved at once with the schema, no question (%s)',
    async (way) => {
      const screen = await openScreen({ autosave: false });

      await screen.open().contracts.enter();
      retitle(screen, 'work');
      inTheMiddle(screen, { side: 'after', file: CONTRACTS_PATH_X }, () => dropX(screen));
      await screen.open().persistence.save();
      expect(screen.status()).toBe('saved');
      expect(screen.open().persistence.hasSettledContracts()).toBe(true);
      expect((await screen.world.places()).sort()).toEqual([
        [SCHEMA_X.id, SCHEMA_X.file],
        [SCHEMA_Z.id, SCHEMA_Z.file],
      ]);
      expect(JSON.parse(await screen.world.get(SCHEMA_X.file)).id).toBe(SCHEMA_X.id);
      expect(JSON.parse(await screen.world.get(CONTRACTS_PATH_X)).edges.e_1[0].title).toBe('work');
      const after = await screen.world.snap();

      await quietly[way](screen);
      expect(await screen.world.snap()).toEqual(after);
      await screen.world.healthy();
    },
  );

  it('an edit of the contracts, X is taken out, then one of the sheet: both are on the disk', async () => {
    const screen = await openScreen({ autosave: false });

    await screen.open().contracts.enter();
    retitle(screen, 'work');
    inTheMiddle(screen, { side: 'after', file: CONTRACTS_PATH_X }, () => dropX(screen));
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(await screen.world.get(CONTRACTS_PATH_X)).toContain('work');
    screen.mark('edit', 'n_edit');
    await screen.open().persistence.save();
    expect(screen.status()).toBe('saved');
    expect(await nodesIn(screen.world, SCHEMA_X.file)).toContain('edit');
    expect(await screen.world.get(CONTRACTS_PATH_X)).toContain('work');
    await screen.world.healthy();
  });

  it.each(['leave', 'close'] as const)(
    'the reversal of an edge: both halves are on the disk after one save, no question (%s)',
    async (way) => {
      const screen = await openScreen({ autosave: false });

      await reversed(screen, async () => {});
      inTheMiddle(screen, { side: 'after', file: CONTRACTS_PATH_X }, () => dropX(screen));
      await screen.open().persistence.save();
      expect(screen.status()).toBe('saved');
      expect(screen.open().persistence.hasSettledContracts()).toBe(true);
      expect(await screen.world.names()).toEqual([
        'x.contracts.json',
        'x.json',
        'z.contracts.json',
        'z.json',
      ]);
      await expectReversedOnDisk(screen, SCHEMA_X.file);
      await quietly[way](screen);
      await screen.world.healthy();
    },
  );

  it('"Start over": refused, the broken file is in a copy, the contracts stay blocked', async () => {
    const screen = await openScreen({ autosave: false });

    await screen.world.put(CONTRACTS_PATH_X, '{oops');
    await screen.open().contracts.enter();
    inTheMiddle(screen, { side: 'after', file: CONTRACTS_PATH_X }, () => dropX(screen));
    await screen
      .open()
      .contracts.startOver()
      .catch(() => null);
    expect(screen.open().store.getState().contracts.kind).toBe('blocked');
    expect(await screen.world.places()).toEqual([[SCHEMA_Z.id, SCHEMA_Z.file]]);
    const kept = await Promise.all(
      (await backupCopies(screen.world)).map((copy) => screen.world.get(`schemas/${copy}`)),
    );

    expect(kept).toEqual(['{oops']);
  });
});

describe('"Start over" is about the file the user was told about', () => {
  const kindOf = (screen: Screen) => screen.open().store.getState().contracts.kind;
  const startOver = (screen: Screen) =>
    screen
      .open()
      .contracts.startOver()
      .catch(() => null);
  const learns = async (screen: Screen) =>
    expect(await screen.session.rename(SCHEMA_D.id, 'New')).toEqual({ ok: true });
  const blockedSchemaA = async (content = '{told') => {
    const screen = await openScreen({ autosave: false, seeds: [SCHEMA_A, SCHEMA_B, SCHEMA_D] });

    await screen.world.put(CONTRACTS_PATH_A, content);
    await screen.open().contracts.enter();
    expect(kindOf(screen)).toBe('blocked');

    return screen;
  };

  const expectRefusedNow = async (screen: Screen) => {
    const before = await screen.world.snap();

    expect(await startOver(screen)).toBeNull();
    expect(await screen.world.snap()).toEqual(before);
    expect(kindOf(screen)).toBe('blocked');
  };

  it('the entries of A and B were swapped with their files, a third schema was renamed: B keeps its contracts', async () => {
    const screen = await blockedSchemaA();

    await swapSchemaFiles(screen.world);
    await learns(screen);
    await expectRefusedNow(screen);
    // And once more: the refusal does not make the new file the one that was told
    await expectRefusedNow(screen);
  });

  it('the swap comes in the middle of that rename', async () => {
    const screen = await blockedSchemaA();

    screen.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () =>
      swapSchemaFiles(screen.world),
    );
    await learns(screen);
    expect(
      screen.session
        .getSnapshot()
        .project.manifest.schemas.find((entry) => entry.id === SCHEMA_A.id)?.file,
    ).toBe(SCHEMA_B.file);
    await expectRefusedNow(screen);
  });

  const MOVED_SHEET_PATH = 'schemas/moved.json';
  const MAC = 'schemas/moved.contracts.json';
  /** A moved, its broken contracts with it; another broken file lies at the new path. */
  const moveSchemaA = async (screen: Screen, there: string | null) => {
    await screen.world.move(SCHEMA_A.file, MOVED_SHEET_PATH);

    if (there !== null) {
      await screen.world.put(MAC, there);
    }

    await screen.world.edit((all) =>
      all.map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file: MOVED_SHEET_PATH } : entry)),
    );
  };

  it.each<[string, (screen: Screen) => Promise<unknown>]>([
    ['"Retry"', (screen) => screen.open().contracts.retry()],
    [
      'the way back to the sheet and in again',
      async (screen) => {
        screen.open().contracts.leave();
        await screen.open().contracts.enter();
      },
    ],
    [
      'the export of the contracts for memory (withContracts)',
      (screen) => screen.open().contracts.withContracts(() => null),
    ],
    [
      'another schema and back',
      async (screen) => {
        screen.session.select(SCHEMA_B.id);
        await waitUntil(() => expect(screen.open().schemaId).toBe(SCHEMA_B.id));
        screen.session.select(SCHEMA_A.id);
        await waitUntil(() => expect(screen.open().schemaId).toBe(SCHEMA_A.id));
        await screen.open().contracts.enter();
      },
    ],
  ])('told anew by %s: the file of now is started over', async (_, again) => {
    const screen = await blockedSchemaA();

    await moveSchemaA(screen, '{there');
    await learns(screen);
    await expectRefusedNow(screen);
    await again(screen);
    expect(kindOf(screen)).toBe('blocked');
    const done = await startOver(screen);

    expect(done).not.toBeNull();
    expect(await screen.world.inner.readText(done!.copy!)).toBe('{there');
    expect(JSON.parse(await screen.world.get(MAC))).toMatchObject({
      schemaId: SCHEMA_A.id,
      edges: {},
    });
    expect(await screen.world.get(CONTRACTS_PATH_A)).toBe('{told');
  });

  it('a load that did not reach the screen does not change what was told', async () => {
    const screen = await blockedSchemaA();

    await moveSchemaA(screen, '{there');
    await learns(screen);
    // The user goes in and back before the file is read: the last word on the screen is still that of a.contracts.json
    let release = (): void => {};

    screen.storage.before(
      { op: 'readText', ends: 'moved.contracts.json', nth: 1 },
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    const loading = screen.open().contracts.retry();

    await settle();
    screen.open().contracts.leave();
    release();
    await loading;

    if (kindOf(screen) === 'blocked') {
      await expectRefusedNow(screen);
    } else {
      expect(await startOver(screen)).toBeNull();
    }

    expect(await screen.world.get(MAC)).toBe('{there');
  });

  it('the export reads the file without telling about it: what was told stays', async () => {
    const screen = await blockedSchemaA();

    await moveSchemaA(screen, '{there');
    await learns(screen);
    expect(await screen.open().contracts.readForExport()).toMatchObject({ ok: false });
    await expectRefusedNow(screen);
  });

  it('nobody interferes: the file told about is started over, twice in a row', async () => {
    const screen = await blockedSchemaA();

    expect((await startOver(screen))?.copy).toMatch(/a\.contracts\..*\.bak\.json$/);
    expect(kindOf(screen)).toBe('ready');
    screen.open().contracts.leave();
    await screen.world.put(CONTRACTS_PATH_A, '{again');
    await screen.open().contracts.enter();
    expect(kindOf(screen)).toBe('blocked');
    expect(await startOver(screen)).not.toBeNull();
    expect(await backupCopies(screen.world)).toHaveLength(2);
  });
});

it('control: `markOf` reads the node by which the storage suites know an edit', () => {
  expect(markOf(schemaOf('sch_1', 'n', 'seen') as never)).toBe('seen');
});
