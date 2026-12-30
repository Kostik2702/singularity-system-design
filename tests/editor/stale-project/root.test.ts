// @vitest-environment node
// SSD-860 (tester): the screen of a project while another program changes the root of project.json (its name, the date
// of creation, the keys the application does not know). Scenarios S-2, S-4, S-11 and S-16 of the ticket, "Start over",
// a file moved in the middle of a save and a project.json that is gone, all through the session. Expectations come from
// the ticket; the files are read past the application. The storage level is in tests/storage/stale-project/root.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { listProjects } from '@/storage/projects';
import { createProjectSession } from '@/features/editor/screen/project-session';
import {
  T0,
  Tap,
  SCHEMA_X,
  SCHEMA_Z,
  memoryWorld,
  ok,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import type { RawEntry, World } from '@tests/storage/stale-project/support';

function until(check: () => void | Promise<void>) {
  return vi.waitFor(check, { timeout: 5000, interval: 10 });
}

const LATE = '2030-01-01T00:00:00.000Z';
const DIGITS = '12345678901234567890';
const ENTRIES: RawEntry[] = [
  { id: 'sch_x', file: 'schemas/x.json', name: 'x' },
  { id: 'sch_z', file: 'schemas/z.json', name: 'z' },
];
const OLD = { name: 'Chat', createdAt: T0, team: 'old', gone: 1, kind: 'text' };
/** The root of the other program without `updatedAt`, which every action sets, and `big`, which is compared by digits. */
const NEW = {
  name: 'Chat 2',
  createdAt: '2025-05-05T00:00:00.000Z',
  team: 'new',
  kind: { deep: [1] },
  added: 'yes',
};

function content(root: object, updatedAt: string, entries: readonly object[]): string {
  return toJsonText({ formatVersion: 1, id: 'prj_1', ...root, updatedAt, schemas: entries });
}

function foreign(entries: readonly object[], root: object = NEW): string {
  return content({ ...root, big: 'BIG' }, LATE, entries).replace('"BIG"', DIGITS);
}

/** The window with the first schema (X) open; the root is still the one of the opening. */
async function openScreen(autosave = false) {
  const world = await memoryWorld([SCHEMA_X, SCHEMA_Z]);

  await world.put('project.json', content(OLD, T0, ENTRIES));
  const { storage, project } = await world.open();
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  session.start();
  await until(() => expect(session.getSnapshot().session).not.toBeNull());
  const open = () => session.getSnapshot().session!;
  const dispatch = (command: unknown) =>
    expect(
      open()
        .store.getState()
        .dispatch(command as never),
    ).toMatchObject({ ok: true });

  return {
    world,
    storage,
    session,
    open,
    onLeave,
    status: () => open().persistence.status,
    save: () => open().persistence.save(),
    /** An edit of the sheet: one more node. */
    mark: (name: string) =>
      dispatch({
        type: 'addNode',
        args: { id: `n_${name}`, type: 'service', name, position: { x: 900, y: 0 } },
      }),
    retitle: (value: string) =>
      dispatch({
        type: 'setContractValue',
        edgeId: 'e_1',
        contractId: 'c_1',
        path: ['title'],
        value,
      }),
  };
}

type Screen = Awaited<ReturnType<typeof openScreen>>;

async function change(world: World, root: object = NEW) {
  return world.put('project.json', foreign(await world.entries(), root));
}

/** The root in the window without the date of the change and the list. */
function inWindow(screen: Screen): object {
  const { updatedAt, schemas, ...root } = screen.session.getSnapshot().project.manifest;

  expect([typeof updatedAt, Array.isArray(schemas)]).toEqual(['string', true]);

  return root;
}

const OF_OLD = { formatVersion: 1, id: 'prj_1', ...OLD };

function held(root: object) {
  return {
    formatVersion: 1,
    id: 'prj_1',
    ...root,
    big: { ['\u0000n']: DIGITS },
  };
}

/** The disk and the window have the root of the other program; the date is of an action begun after `since`. */
async function kept(screen: Screen, since: number, root: object = NEW): Promise<string> {
  const { updatedAt, schemas, big, ...rest } = await screen.world.raw();

  expect(rest).toStrictEqual({ formatVersion: 1, id: 'prj_1', ...root });
  expect(typeof big).toBe('number');
  expect(await screen.world.get('project.json')).toContain(`"big": ${DIGITS},`);
  const at = Date.parse(updatedAt as string);

  expect(at).toBeGreaterThanOrEqual(since);
  expect(at).toBeLessThanOrEqual(Date.now());
  expect(inWindow(screen)).toStrictEqual(held(root));
  const { manifest } = screen.session.getSnapshot().project;

  expect(manifest.updatedAt).toBe(updatedAt);
  expect(manifest.schemas).toEqual(schemas);

  return updatedAt as string;
}

describe('S-2 the window goes on with the root that was written', () => {
  const enter = async (screen: Screen) => {
    await screen.open().contracts.enter();
    expect(screen.open().store.getState().contracts.kind).toBe('ready');
  };

  it.each<[string, (screen: Screen) => Promise<unknown>, (screen: Screen) => Promise<unknown>]>([
    [
      'edits the sheet of X, edits it again',
      async (screen) => {
        screen.mark('first');
        await screen.save();
      },
      async (screen) => {
        screen.mark('second');
        await screen.save();
      },
    ],
    [
      'edits a contract of X, renames Z',
      async (screen) => {
        await enter(screen);
        screen.retitle('first');
        await screen.save();
        expect(await screen.world.get('schemas/x.contracts.json')).toContain('first');
      },
      async (screen) =>
        expect(await screen.session.rename(SCHEMA_Z.id, 'New')).toEqual({ ok: true }),
    ],
    [
      'creates a schema, deletes Z',
      async (screen) => expect(await screen.session.create('v')).toEqual({ ok: true }),
      async (screen) => expect(await screen.session.remove(SCHEMA_Z.id)).toEqual({ ok: true }),
    ],
  ])('%s', async (_label, first, second) => {
    const screen = await openScreen();

    await change(screen.world);
    expect(inWindow(screen)).toStrictEqual(OF_OLD);
    let since = Date.now();

    await first(screen);
    expect(screen.status()).toBe('saved');
    await kept(screen, since);
    since = Date.now();
    await second(screen);
    expect(screen.status()).toBe('saved');
    await kept(screen, since);
    await screen.world.healthy();
  });

  it('autosave writes the edit: the root of the other program, one write of project.json', async () => {
    const screen = await openScreen(true);

    await change(screen.world);
    screen.storage.log = [];
    const since = Date.now();

    screen.mark('first');
    await until(() => expect(screen.status()).toBe('saved'));
    await kept(screen, since);
    const own = screen.storage.log
      .filter((call) => call.path.endsWith('project.json'))
      .map((call) => call.op);

    expect(own).toEqual(['readText', 'readText', 'writeText']);
  });

  it('starts broken contracts over', async () => {
    const screen = await openScreen();

    await screen.world.put('schemas/x.contracts.json', '{oops');
    await screen.open().contracts.enter();
    expect(screen.open().store.getState().contracts.kind).toBe('blocked');
    await change(screen.world);
    const since = Date.now();

    expect(await screen.open().contracts.startOver()).not.toBeNull();
    expect(screen.open().store.getState().contracts.kind).toBe('ready');
    await kept(screen, since);
  });

  it('the file of X is moved in the middle of a save: the repeat ends with the last root', async () => {
    const screen = await openScreen();

    await change(screen.world);
    screen.mark('first');
    const since = Date.now();
    const last = { ...NEW, name: 'Chat 3' };

    screen.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
      await screen.world.move(SCHEMA_X.file, 'schemas/moved.json');
      await screen.world.move('schemas/x.contracts.json', 'schemas/moved.contracts.json');
      await screen.world.edit((all) =>
        all.map((entry) =>
          entry.id === SCHEMA_X.id ? { ...entry, file: 'schemas/moved.json' } : entry,
        ),
      );
      await change(screen.world, last);
    });
    await screen.save();
    expect(screen.status()).toBe('saved');
    await kept(screen, since, last);
    expect(await screen.world.fileOf(SCHEMA_X.id)).toBe('schemas/moved.json');
    expect(await screen.world.get('schemas/moved.json')).toContain('"first"');
  });

  it('project.json is deleted after the first save: the next one writes the changed root', async () => {
    const screen = await openScreen();

    await change(screen.world);
    screen.mark('first');
    await screen.save();
    await screen.world.remove('project.json');
    screen.mark('second');
    const since = Date.now();

    await screen.save();
    expect(screen.status()).toBe('saved');
    await kept(screen, since);
  });
});

describe('S-4 a refusal leaves the root of the window, the root of the disk is written after the repair', () => {
  it.each<[string, (screen: Screen) => Promise<void>, object]>([
    [
      'the file breaks off in the middle',
      async (screen) => {
        const whole = await screen.world.get('project.json');

        await screen.world.put('project.json', whole.slice(0, whole.length / 2));
      },
      { code: 'manifest_unreadable', reason: 'corrupt' },
    ],
    [
      'the format of the file is newer',
      async (screen) => {
        const whole = await screen.world.get('project.json');
        const newer = whole.replace('"formatVersion": 1', '"formatVersion": 2');

        expect(newer).not.toBe(whole);
        await screen.world.put('project.json', newer);
      },
      { code: 'manifest_unreadable', reason: 'newer_version' },
    ],
    [
      'the reading of the file fails',
      async (screen) => screen.storage.break('readText', 'project.json'),
      { code: 'manifest_unreadable', reason: 'io' },
    ],
    [
      'the reading passes, the writing fails',
      async (screen) => screen.storage.break('writeText', 'project.json'),
      { code: 'io' },
    ],
  ])('%s', async (_label, spoil, error) => {
    const screen = await openScreen();

    await change(screen.world);
    await spoil(screen);
    const before = await screen.world.get('project.json');

    screen.mark('edit');
    await screen.save();
    expect(screen.status()).toBe('error');
    expect(screen.open().persistence.lastError).toMatchObject({ projectError: error });
    expect(await screen.world.get('project.json')).toBe(before);
    expect(inWindow(screen)).toStrictEqual(OF_OLD);
    expect(screen.session.getSnapshot().project.manifest.updatedAt).toBe(T0);

    screen.storage.mend();
    await screen.world.put('project.json', foreign(ENTRIES));
    const since = Date.now();

    await screen.save();
    expect(screen.status()).toBe('saved');
    await kept(screen, since);
    expect(await screen.world.get(SCHEMA_X.file)).toContain('"edit"');
  });
});

it('S-11 the schema file is written, project.json is refused: the next save writes the newer root', async () => {
  const screen = await openScreen();

  await change(screen.world);
  screen.storage.break('writeText', 'project.json');
  screen.mark('edit');
  await screen.save();
  expect(screen.status()).toBe('error');
  expect(await screen.world.get(SCHEMA_X.file)).toContain('"edit"');
  expect(inWindow(screen)).toStrictEqual(OF_OLD);

  const last = { ...NEW, name: 'Chat 3' };

  await change(screen.world, last);
  screen.storage.mend();
  const since = Date.now();

  await screen.save();
  expect(screen.status()).toBe('saved');
  await kept(screen, since, last);
});

it.each([true, false])(
  'S-16 nothing is edited: nothing is written and the window shows the old name (autosave %s)',
  async (autosave) => {
    const screen = await openScreen(autosave);

    await change(screen.world);
    const before = await screen.world.snap();

    screen.storage.log = [];
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(inWindow(screen)).toStrictEqual(OF_OLD);
    expect(screen.session.getSnapshot().leaveQuestion).toBeNull();
    screen.session.leave();
    await until(() => expect(screen.onLeave).toHaveBeenCalledTimes(1));
    expect(screen.session.getSnapshot().leaveQuestion).toBeNull();
    expect(screen.storage.log).toEqual([]);
    expect(await screen.world.snap()).toEqual(before);
    const list = ok(await listProjects(new Tap(screen.world.inner), screen.world.root));

    expect(
      list.map((project) => ('error' in project ? project.error : project.manifest.name)),
    ).toEqual(['Chat 2']);
    // control: the log does see a write of this window
    screen.storage.log = [];
    await screen.storage.writeText(
      screen.world.path(SCHEMA_Z.file),
      toJsonText(schemaOf(SCHEMA_Z.id, SCHEMA_Z.name)),
    );
    expect(screen.storage.log).toHaveLength(1);
  },
);
