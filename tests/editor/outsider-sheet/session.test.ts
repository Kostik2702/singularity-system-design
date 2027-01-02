// The session of a project where a sheet of a schema outside the project lies under a name of the deleted one: what the
// message says of it, whose word counts, `project.json` or the list of the window, and when the message goes.
import { describe, expect, it } from 'vitest';
import { deferred } from '@/features/app-context/test-support';
import { noticeText } from '@/features/editor/screen/errors';
import { i18n, initI18n } from '@/i18n';
import { PATH, start, until } from '@tests/editor/foreign-file/session-room';
import type { SessionRoom } from '@tests/editor/foreign-file/session-room';
import { SCHEMA_A, SCHEMA_B, SCHEMA_D, whole } from '@tests/storage/foreign-file/support';
import { say } from '@tests/storage/foreign-file/texts';
import { ok, textAt } from '@tests/storage/stale-project/support';
import type { Seed } from '@tests/storage/stale-project/support';

const CONTRACTS = 'schemas/a.contracts.json';
/** Another name in the list of the window than in the file left behind. */
const SCHEMA_Z: Seed = { id: 'sch_z', name: 'Из списка', file: 'schemas/z.json' };
const LEFT = whole(SCHEMA_Z.id, 'Чужая');
const TOLD = {
  kind: 'deletedFileKept',
  name: SCHEMA_A.name,
  ownerId: SCHEMA_Z.id,
  owner: 'Чужая',
  path: PATH,
};

function noSetup(): Promise<void> {
  return Promise.resolve();
}

async function startAtStock(seeds?: Seed[]): Promise<SessionRoom> {
  const room = await start(noSetup, { seeds });

  await room.choose(SCHEMA_D.id);

  return room;
}

function dropEntry({ world }: SessionRoom, id: string): Promise<void> {
  return world.edit((all) => all.filter((entry) => entry.id !== id));
}

/** A is deleted with the sheet of Z in its place, D is open. */
async function deleted(): Promise<SessionRoom> {
  const room = await startAtStock();

  await room.world.put(SCHEMA_A.file, LEFT);
  expect(await room.remove(SCHEMA_A.id)).toEqual({ ok: true });
  expect(room.notice()).toStrictEqual(TOLD);

  return room;
}

describe('the window has Z in its list, project.json does not', () => {
  const SEEDS = [SCHEMA_A, SCHEMA_B, SCHEMA_D, SCHEMA_Z];

  async function prepared(place: string): Promise<SessionRoom> {
    const room = await startAtStock(SEEDS);

    await dropEntry(room, SCHEMA_Z.id);
    await room.world.put(place, LEFT);

    return room;
  }

  it.each([
    ['the sheet of A, its entry there', { place: SCHEMA_A.file, isEntryGone: false }],
    ['the sheet of A, its entry gone', { place: SCHEMA_A.file, isEntryGone: true }],
    ['the contracts of A, its entry there', { place: CONTRACTS, isEntryGone: false }],
    ['the contracts of A, its entry gone', { place: CONTRACTS, isEntryGone: true }],
  ])('under the name of %s: told by the name in the file', async (_, { place, isEntryGone }) => {
    const room = await prepared(place);

    await room.world.remove(SCHEMA_Z.file);

    if (isEntryGone) {
      await dropEntry(room, SCHEMA_A.id);
    }

    expect(room.list()).toContain(SCHEMA_Z.id);
    expect(await room.remove(SCHEMA_A.id)).toEqual({ ok: true });

    expect(await room.world.fileOf(SCHEMA_Z.id)).toBeUndefined();
    expect(room.notice()).toStrictEqual({ ...TOLD, path: room.world.path(place) });
    expect(await textAt(room.world, place)).toBe(LEFT);
  });

  it('control: its own sheet is whole, so this deletion returns the entry: a name to give back', async () => {
    const room = await prepared(SCHEMA_A.file);

    await room.remove(SCHEMA_A.id);

    expect(await room.world.fileOf(SCHEMA_Z.id)).toBe(SCHEMA_Z.file);
    expect(room.notice()).toStrictEqual({ ...TOLD, owner: 'Из списка', file: 'z.json' });
  });
});

describe('when the message goes', () => {
  const OTHER = whole('sch_y', 'Третья');

  it('another schema is opened: no message', async () => {
    const room = await deleted();

    await room.choose(SCHEMA_B.id);

    expect(room.notice()).toBeNull();
    expect(await textAt(room.world, SCHEMA_A.file)).toBe(LEFT);
  });

  it.each([
    ['in place: no message', { content: null, told: null }],
    [
      'replaced by a third sheet: the message is about that one',
      {
        content: OTHER,
        told: {
          ...TOLD,
          name: SCHEMA_D.name,
          ownerId: 'sch_y',
          owner: 'Третья',
          path: '/work/proj/schemas/d.json',
        },
      },
    ],
  ])('D is deleted, its sheet %s', async (_, { content, told }) => {
    const room = await deleted();

    if (content !== null) {
      await room.world.put(SCHEMA_D.file, content);
    }

    expect(await room.remove(SCHEMA_D.id)).toEqual({ ok: true });

    expect(room.notice()).toStrictEqual(told);
    expect(await textAt(room.world, SCHEMA_A.file)).toBe(LEFT);
  });

  it('D is confirmed while A is being deleted: the message about A stays', async () => {
    const room = await start();

    await room.choose(SCHEMA_B.id);
    await room.world.put(SCHEMA_A.file, LEFT);
    const gate = deferred();

    room.storage.before({ op: 'writeText', ends: 'project.json', nth: 1 }, () => gate.promise);
    const both = [room.remove(SCHEMA_A.id), room.remove(SCHEMA_D.id)];

    gate.release();

    expect(await Promise.all(both)).toEqual([{ ok: true }, { ok: true }]);
    expect(room.list()).toEqual([SCHEMA_B.id]);
    expect(room.notice()).toStrictEqual(TOLD);
  });

  it.each([
    ['afterwards', false],
    ['meanwhile', true],
  ])(
    'the open Z of the window alone is deleted %s: no message, the file stays',
    async (_, isQueued) => {
      const room = await start(noSetup, { seeds: [SCHEMA_A, SCHEMA_B, SCHEMA_Z] });

      await room.choose(SCHEMA_Z.id);
      await dropEntry(room, SCHEMA_Z.id);
      await room.world.remove(SCHEMA_Z.file);
      await room.world.put(SCHEMA_A.file, LEFT);
      const removing = room.remove(SCHEMA_A.id);

      if (!isQueued) {
        await removing;
        expect(room.notice()).toStrictEqual(TOLD);
        expect(room.list()).toContain(SCHEMA_Z.id);
      }

      expect(await Promise.all([removing, room.remove(SCHEMA_Z.id)])).toEqual([
        { ok: true },
        { ok: true },
      ]);

      expect(room.list()).toEqual([SCHEMA_B.id]);
      expect(room.notice()).toBeNull();
      expect(await textAt(room.world, SCHEMA_A.file)).toBe(LEFT);
    },
  );
});

describe('the sheets of A and B are swapped, both are deleted, D is open', () => {
  interface Order {
    first: Seed;
    second: Seed;
    isQueued: boolean;
  }

  it.each<[string, Order]>([
    ['A, then B', { first: SCHEMA_A, second: SCHEMA_B, isQueued: false }],
    ['B, then A', { first: SCHEMA_B, second: SCHEMA_A, isQueued: false }],
    ['A, and B confirmed meanwhile', { first: SCHEMA_A, second: SCHEMA_B, isQueued: true }],
  ])('%s: both sheets stay, the message is about the second', async (_, order) => {
    const { first, second, isQueued } = order;
    const room = await startAtStock();

    await room.world.swap(SCHEMA_A.file, SCHEMA_B.file);
    const [left, right] = [
      await room.world.get(SCHEMA_A.file),
      await room.world.get(SCHEMA_B.file),
    ];
    const removing = room.remove(first.id);

    if (!isQueued) {
      await removing;
      expect(room.notice()).toMatchObject({ name: first.name, ownerId: second.id });
    }

    await Promise.all([removing, room.remove(second.id)]);

    expect(room.notice()).toStrictEqual({
      kind: 'deletedFileKept',
      name: second.name,
      ownerId: first.id,
      owner: first.name,
      path: room.world.path(second.file),
    });
    expect(await room.world.names()).toEqual(['a.json', 'b.json', 'd.contracts.json', 'd.json']);
    expect({
      left: await room.world.get(SCHEMA_A.file),
      right: await room.world.get(SCHEMA_B.file),
    }).toEqual({ left, right });
  });
});

describe('another window deleted A and left the sheet', () => {
  async function deletedElsewhere(): Promise<SessionRoom> {
    const room = await startAtStock();

    await room.world.put(SCHEMA_A.file, LEFT);
    ok(await (await room.world.open()).drop(SCHEMA_A.id));

    return room;
  }

  it('this one has A in its list and deletes it too: the message stands here as well', async () => {
    const room = await deletedElsewhere();

    expect(await room.remove(SCHEMA_A.id)).toEqual({ ok: true });

    expect(room.notice()).toStrictEqual(TOLD);
    expect(await textAt(room.world, SCHEMA_A.file)).toBe(LEFT);
  });

  it('this one saves D twice: A does not come back into the project', async () => {
    const room = await deletedElsewhere();
    const { persistence, store } = room.session.getSnapshot().session ?? expect.fail('no sheet');

    for (const name of ['first', 'second']) {
      store.getState().dispatch({ type: 'updateNode', id: 'n_1', patch: { name } });
      await persistence.saveAll();
    }

    expect((await room.world.places()).map(([id]) => id)).toEqual([SCHEMA_B.id, SCHEMA_D.id]);
    expect(await room.world.get(SCHEMA_D.file)).toContain('"second"');
    expect(await textAt(room.world, SCHEMA_A.file)).toBe(LEFT);
  });

  it('git returns the entry of A: its opening is refused and names the sheet', async () => {
    initI18n('ru');
    const room = await startAtStock();

    await room.world.put(SCHEMA_A.file, LEFT);
    room.session.select(SCHEMA_A.id);
    await until(() => expect(room.notice()).not.toBeNull());

    expect(noticeText(i18n.t.bind(i18n), room.notice() ?? expect.fail('no message'))).toBe(
      `Не удалось открыть схему «Заказы». ${say('schemaFileOutsider', 'ru', {
        path: PATH,
        owner: 'Чужая',
      })}`,
    );
  });
});

describe('the open A has an unsaved edit and the sheet of Z in its place', () => {
  it.each([
    ['autosave off', false],
    ['autosave on', true],
  ])('%s: the deletion takes the edit, never writes over the sheet', async (_, isAutosaveOn) => {
    const room = await start(noSetup, { isAutosaveOn });
    const { store } = room.session.getSnapshot().session ?? expect.fail('no sheet');

    await room.world.put(SCHEMA_A.file, LEFT);
    store
      .getState()
      .dispatch({ type: 'updateNode', id: 'n_1', patch: { name: 'mine, not saved' } });
    expect(await room.remove(SCHEMA_A.id)).toEqual({ ok: true });

    expect(room.openId()).toBe(SCHEMA_B.id);
    expect(room.notice()).toStrictEqual(TOLD);
    expect(await textAt(room.world, SCHEMA_A.file)).toBe(LEFT);
    expect(await room.world.names()).toEqual([
      'a.json',
      'b.contracts.json',
      'b.json',
      'd.contracts.json',
      'd.json',
    ]);
  });
});
