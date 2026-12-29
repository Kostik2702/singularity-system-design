// @vitest-environment node
// SSD-860 (tester): the screen of a project while another program changes the root of project.json (its name, the date
// of creation, the keys the application does not know). Scenarios S-2, S-4, S-11 and S-16 of the ticket, "Start over",
// a file moved in the middle of a save and a project.json that is gone, all through the session. Expectations come from
// the ticket; the files are read past the application. The storage level is in tests/storage/stale-project/root.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { listProjects } from '../../../src/storage/projects';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import {
  T0,
  Tap,
  X,
  Z,
  memoryWorld,
  ok,
  schemaOf,
  text,
} from '../../storage/stale-project/support';
import type { RawEntry, World } from '../../storage/stale-project/support';

const until = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 5000, interval: 10 });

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
const content = (root: object, updatedAt: string, entries: readonly object[]): string =>
  text({ formatVersion: 1, id: 'prj_1', ...root, updatedAt, schemas: entries });
const foreign = (entries: readonly object[], root: object = NEW): string =>
  content({ ...root, big: 'BIG' }, LATE, entries).replace('"BIG"', DIGITS);

/** The window with the first schema (X) open; the root is still the one of the opening. */
async function screen(autosave = false) {
  const w = await memoryWorld([X, Z]);

  await w.put('project.json', content(OLD, T0, ENTRIES));
  const { st, project } = await w.open();
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage: st,
    initial: project,
    getAutosave: () => autosave,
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
    w,
    st,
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

type Screen = Awaited<ReturnType<typeof screen>>;
const change = async (w: World, root: object = NEW) =>
  w.put('project.json', foreign(await w.entries(), root));

/** The root in the window without the date of the change and the list. */
const inWindow = (s: Screen): object => {
  const { updatedAt, schemas, ...root } = s.session.getSnapshot().project.manifest;

  expect([typeof updatedAt, Array.isArray(schemas)]).toEqual(['string', true]);

  return root;
};

const OF_OLD = { formatVersion: 1, id: 'prj_1', ...OLD };
const held = (root: object) => ({
  formatVersion: 1,
  id: 'prj_1',
  ...root,
  big: { ['\u0000n']: DIGITS },
});

/** The disk and the window have the root of the other program; the date is of an action begun after `since`. */
async function kept(s: Screen, since: number, root: object = NEW): Promise<string> {
  const { updatedAt, schemas, big, ...rest } = await s.w.raw();

  expect(rest).toStrictEqual({ formatVersion: 1, id: 'prj_1', ...root });
  expect(typeof big).toBe('number');
  expect(await s.w.get('project.json')).toContain(`"big": ${DIGITS},`);
  const at = Date.parse(updatedAt as string);

  expect(at).toBeGreaterThanOrEqual(since);
  expect(at).toBeLessThanOrEqual(Date.now());
  expect(inWindow(s)).toStrictEqual(held(root));
  const { manifest } = s.session.getSnapshot().project;

  expect(manifest.updatedAt).toBe(updatedAt);
  expect(manifest.schemas).toEqual(schemas);

  return updatedAt as string;
}

describe('S-2 the window goes on with the root that was written', () => {
  const enter = async (s: Screen) => {
    await s.open().contracts.enter();
    expect(s.open().store.getState().contracts.kind).toBe('ready');
  };

  it.each<[string, (s: Screen) => Promise<unknown>, (s: Screen) => Promise<unknown>]>([
    [
      'edits the sheet of X, edits it again',
      async (s) => {
        s.mark('first');
        await s.save();
      },
      async (s) => {
        s.mark('second');
        await s.save();
      },
    ],
    [
      'edits a contract of X, renames Z',
      async (s) => {
        await enter(s);
        s.retitle('first');
        await s.save();
        expect(await s.w.get('schemas/x.contracts.json')).toContain('first');
      },
      async (s) => expect(await s.session.rename(Z.id, 'New')).toEqual({ ok: true }),
    ],
    [
      'creates a schema, deletes Z',
      async (s) => expect(await s.session.create('v')).toEqual({ ok: true }),
      async (s) => expect(await s.session.remove(Z.id)).toEqual({ ok: true }),
    ],
  ])('%s', async (_label, first, second) => {
    const s = await screen();

    await change(s.w);
    expect(inWindow(s)).toStrictEqual(OF_OLD);
    let since = Date.now();

    await first(s);
    expect(s.status()).toBe('saved');
    await kept(s, since);
    since = Date.now();
    await second(s);
    expect(s.status()).toBe('saved');
    await kept(s, since);
    await s.w.healthy();
  });

  it('autosave writes the edit: the root of the other program, one write of project.json', async () => {
    const s = await screen(true);

    await change(s.w);
    s.st.log = [];
    const since = Date.now();

    s.mark('first');
    await until(() => expect(s.status()).toBe('saved'));
    await kept(s, since);
    const own = s.st.log.filter((c) => c.path.endsWith('project.json')).map((c) => c.op);

    expect(own).toEqual(['readText', 'readText', 'writeText']);
  });

  it('starts broken contracts over', async () => {
    const s = await screen();

    await s.w.put('schemas/x.contracts.json', '{oops');
    await s.open().contracts.enter();
    expect(s.open().store.getState().contracts.kind).toBe('blocked');
    await change(s.w);
    const since = Date.now();

    expect(await s.open().contracts.startOver()).not.toBeNull();
    expect(s.open().store.getState().contracts.kind).toBe('ready');
    await kept(s, since);
  });

  it('the file of X is moved in the middle of a save: the repeat ends with the last root', async () => {
    const s = await screen();

    await change(s.w);
    s.mark('first');
    const since = Date.now();
    const last = { ...NEW, name: 'Chat 3' };

    s.st.before('readText', 'project.json', 2, async () => {
      await s.w.move(X.file, 'schemas/moved.json');
      await s.w.move('schemas/x.contracts.json', 'schemas/moved.contracts.json');
      await s.w.edit((all) =>
        all.map((e) => (e.id === X.id ? { ...e, file: 'schemas/moved.json' } : e)),
      );
      await change(s.w, last);
    });
    await s.save();
    expect(s.status()).toBe('saved');
    await kept(s, since, last);
    expect(await s.w.fileOf(X.id)).toBe('schemas/moved.json');
    expect(await s.w.get('schemas/moved.json')).toContain('"first"');
  });

  it('project.json is deleted after the first save: the next one writes the changed root', async () => {
    const s = await screen();

    await change(s.w);
    s.mark('first');
    await s.save();
    await s.w.remove('project.json');
    s.mark('second');
    const since = Date.now();

    await s.save();
    expect(s.status()).toBe('saved');
    await kept(s, since);
  });
});

describe('S-4 a refusal leaves the root of the window, the root of the disk is written after the repair', () => {
  it.each<[string, (s: Screen) => Promise<void>, object]>([
    [
      'the file breaks off in the middle',
      async (s) => {
        const whole = await s.w.get('project.json');

        await s.w.put('project.json', whole.slice(0, whole.length / 2));
      },
      { code: 'manifest_unreadable', reason: 'corrupt' },
    ],
    [
      'the format of the file is newer',
      async (s) => {
        const whole = await s.w.get('project.json');
        const newer = whole.replace('"formatVersion": 1', '"formatVersion": 2');

        expect(newer).not.toBe(whole);
        await s.w.put('project.json', newer);
      },
      { code: 'manifest_unreadable', reason: 'newer_version' },
    ],
    [
      'the reading of the file fails',
      async (s) => s.st.break('readText', 'project.json'),
      { code: 'manifest_unreadable', reason: 'io' },
    ],
    [
      'the reading passes, the writing fails',
      async (s) => s.st.break('writeText', 'project.json'),
      { code: 'io' },
    ],
  ])('%s', async (_label, spoil, error) => {
    const s = await screen();

    await change(s.w);
    await spoil(s);
    const before = await s.w.get('project.json');

    s.mark('edit');
    await s.save();
    expect(s.status()).toBe('error');
    expect(s.open().persistence.lastError).toMatchObject({ projectError: error });
    expect(await s.w.get('project.json')).toBe(before);
    expect(inWindow(s)).toStrictEqual(OF_OLD);
    expect(s.session.getSnapshot().project.manifest.updatedAt).toBe(T0);

    s.st.mend();
    await s.w.put('project.json', foreign(ENTRIES));
    const since = Date.now();

    await s.save();
    expect(s.status()).toBe('saved');
    await kept(s, since);
    expect(await s.w.get(X.file)).toContain('"edit"');
  });
});

it('S-11 the schema file is written, project.json is refused: the next save writes the newer root', async () => {
  const s = await screen();

  await change(s.w);
  s.st.break('writeText', 'project.json');
  s.mark('edit');
  await s.save();
  expect(s.status()).toBe('error');
  expect(await s.w.get(X.file)).toContain('"edit"');
  expect(inWindow(s)).toStrictEqual(OF_OLD);

  const last = { ...NEW, name: 'Chat 3' };

  await change(s.w, last);
  s.st.mend();
  const since = Date.now();

  await s.save();
  expect(s.status()).toBe('saved');
  await kept(s, since, last);
});

it.each([true, false])(
  'S-16 nothing is edited: nothing is written and the window shows the old name (autosave %s)',
  async (autosave) => {
    const s = await screen(autosave);

    await change(s.w);
    const before = await s.w.snap();

    s.st.log = [];
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(inWindow(s)).toStrictEqual(OF_OLD);
    expect(s.session.getSnapshot().leaveQuestion).toBeNull();
    s.session.leave();
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    expect(s.session.getSnapshot().leaveQuestion).toBeNull();
    expect(s.st.log).toEqual([]);
    expect(await s.w.snap()).toEqual(before);
    const list = ok(await listProjects(new Tap(s.w.inner), s.w.root));

    expect(list.map((p) => ('error' in p ? p.error : p.manifest.name))).toEqual(['Chat 2']);
    // control: the log does see a write of this window
    s.st.log = [];
    await s.st.writeText(s.w.path(Z.file), text(schemaOf(Z.id, Z.name)));
    expect(s.st.log).toHaveLength(1);
  },
);
