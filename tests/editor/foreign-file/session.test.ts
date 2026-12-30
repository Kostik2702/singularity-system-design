// The session of a project over a storage in memory, with files changed past the window after it has opened the
// project.
import { describe, expect, it, vi } from 'vitest';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { deferred } from '@/features/app-context/test-support';
import type { World } from '@tests/storage/stale-project/support';
import {
  SCHEMA_A,
  SCHEMA_B,
  SCHEMA_D,
  broken,
  contracts,
  shop,
  whole,
} from '@tests/storage/foreign-file/support';

const PATH = '/work/proj/schemas/a.json';

function until(check: () => void) {
  return vi.waitFor(check, { timeout: 6000, interval: 5 });
}

async function start(prepare?: (world: World) => Promise<unknown>) {
  const world = await shop();

  await prepare?.(world);
  const { storage, project } = await world.open();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: vi.fn(),
  });

  session.start();
  const openId = () => session.getSnapshot().session?.schemaId ?? null;

  await until(() => expect(openId()).toBe(SCHEMA_A.id));

  return {
    world,
    storage,
    session,
    openId,
    notice: () => session.getSnapshot().notice,
    async choose(id: string) {
      session.select(id);
      await until(() => expect(openId()).toBe(id));
    },
    list: () => session.getSnapshot().project.manifest.schemas.map((entry) => entry.id),
    remove: (id: string) => session.remove(id),
  };
}

function kept(file = 'b.json', owner = 'Оплата'): EditorNotice {
  return {
    kind: 'deletedFileKept',
    name: 'Заказы',
    ownerId: SCHEMA_B.id,
    owner,
    path: PATH,
    file,
  };
}

type Prep = (world: World) => Promise<unknown>;

async function copySchemaB(world: World): Promise<unknown> {
  return world.put(SCHEMA_A.file, await world.get(SCHEMA_B.file));
}

function swap(world: World): Promise<unknown> {
  return world.swap(SCHEMA_A.file, SCHEMA_B.file);
}

function without(id: string): Prep {
  return (world) => world.edit((entries) => entries.filter((entry) => entry.id !== id));
}

describe('S-4: after A is deleted the message is about the file that was left', () => {
  interface RemovalCase {
    prepare: Prep;
    open: string;
    after: string | null;
  }

  it.each<[string, RemovalCase]>([
    ['a is a copy of b', { prepare: copySchemaB, open: SCHEMA_A.id, after: SCHEMA_B.id }],
    [
      'a is a broken B',
      {
        prepare: (world) => world.put(SCHEMA_A.file, broken(SCHEMA_B.id, SCHEMA_B.name)),
        open: SCHEMA_D.id,
        after: SCHEMA_D.id,
      },
    ],
    ['a and b swapped, A open', { prepare: swap, open: SCHEMA_A.id, after: null }],
    [
      'b.json moved over a.json',
      {
        prepare: (world) => world.move(SCHEMA_B.file, SCHEMA_A.file),
        open: SCHEMA_A.id,
        after: null,
      },
    ],
    ['a and b swapped, D open', { prepare: swap, open: SCHEMA_D.id, after: SCHEMA_D.id }],
    [
      'a is a copy of b, the record of B removed',
      {
        prepare: async (world) => {
          await copySchemaB(world);
          await without(SCHEMA_B.id)(world);
        },
        open: SCHEMA_D.id,
        after: SCHEMA_D.id,
      },
    ],
  ])('%s', async (_name, { prepare, open, after }) => {
    const stage = await start();

    if (open !== SCHEMA_A.id) {
      await stage.choose(open);
    }

    await prepare(stage.world);
    const left = await stage.world.get(SCHEMA_A.file);

    expect(await stage.remove(SCHEMA_A.id)).toEqual({ ok: true });
    expect(stage.notice()).toEqual(kept());
    expect(stage.openId()).toBe(after);
    expect(await stage.world.get(SCHEMA_A.file)).toBe(left);
    expect(stage.list()).not.toContain(SCHEMA_A.id);
  });
});

describe('S-5: no message', () => {
  it.each<[string, Prep, string | null]>([
    ['files in place', async () => undefined, null],
    ['a whole outsider', (world) => world.put(SCHEMA_A.file, whole('sch_z', 'Чужая')), null],
    [
      'contracts of B at the place of a.json',
      (world) => world.put(SCHEMA_A.file, contracts(SCHEMA_B.id)),
      'kept',
    ],
    [
      'contracts of B beside a.json',
      (world) => world.put('schemas/a.contracts.json', contracts(SCHEMA_B.id)),
      null,
    ],
    [
      'another window deleted A and gave a.json to B',
      async (world) => {
        await world.put(SCHEMA_A.file, whole(SCHEMA_B.id, SCHEMA_B.name));
        await world.edit((entries) =>
          entries
            .filter((entry) => entry.id !== SCHEMA_A.id)
            .map((entry) => (entry.id === SCHEMA_B.id ? { ...entry, file: SCHEMA_A.file } : entry)),
        );
      },
      'kept',
    ],
    [
      'B record and b.json removed outside',
      async (world) => {
        await world.put(SCHEMA_A.file, whole(SCHEMA_B.id, SCHEMA_B.name));
        await without(SCHEMA_B.id)(world);
        await world.remove(SCHEMA_B.file);
      },
      'kept',
    ],
  ])('%s', async (_name, prepare, left) => {
    const stage = await start();

    await stage.choose(SCHEMA_D.id);
    await prepare(stage.world);
    const isThere = await stage.world.has(SCHEMA_A.file);
    const content = isThere ? await stage.world.get(SCHEMA_A.file) : null;

    expect(await stage.remove(SCHEMA_A.id)).toEqual({ ok: true });
    expect(stage.notice()).toBeNull();
    expect(stage.list()).not.toContain(SCHEMA_A.id);

    if (left === null) {
      expect(await stage.world.has(SCHEMA_A.file)).toBe(false);
    } else {
      expect(await stage.world.get(SCHEMA_A.file)).toBe(content);
    }
  });

  it('the removal of a.json fails', async () => {
    const stage = await start();

    await stage.choose(SCHEMA_D.id);
    stage.storage.break('remove', SCHEMA_A.file);
    await stage.remove(SCHEMA_A.id);
    expect(stage.notice()).toBeNull();
    expect(await stage.world.has(SCHEMA_A.file)).toBe(true);
  });
});

describe('S-6: the owner deleted right after', () => {
  it('B confirmed while A was being deleted: no message is left', async () => {
    const stage = await start();

    await stage.choose(SCHEMA_D.id);
    await swap(stage.world);
    const gate = deferred();

    stage.storage.before({ op: 'writeText', ends: 'project.json', nth: 1 }, () => gate.promise);
    const first = stage.remove(SCHEMA_A.id);
    const second = stage.remove(SCHEMA_B.id);

    gate.release();
    await Promise.all([first, second]);
    expect(stage.list()).toEqual([SCHEMA_D.id]);
    expect(stage.notice()).toBeNull();
  });
});

describe('S-8: the name to give back and the title of the owner', () => {
  it('different folders: the path of project.json', async () => {
    const stage = await start(async (world) => {
      await world.inner.mkdir(world.path('schemas/sub'));
      await world.move(SCHEMA_B.file, 'schemas/sub/b.json');
      await world.edit((entries) =>
        entries.map((entry) =>
          entry.id === SCHEMA_B.id ? { ...entry, file: 'schemas/sub/b.json' } : entry,
        ),
      );
    });

    await stage.choose(SCHEMA_D.id);
    await stage.world.swap(SCHEMA_A.file, 'schemas/sub/b.json');
    await stage.remove(SCHEMA_A.id);
    expect(stage.notice()).toEqual(kept('schemas/sub/b.json'));
  });

  it.each([
    ['blank in project.json after the opening', '   ', 'b'],
    ['renamed in project.json after the opening', 'Новое', 'Новое'],
  ])('%s', async (_name, name, shown) => {
    const stage = await start();

    await stage.choose(SCHEMA_D.id);
    await swap(stage.world);
    await stage.world.edit((entries) =>
      entries.map((entry) => (entry.id === SCHEMA_B.id ? { ...entry, name } : entry)),
    );
    await stage.remove(SCHEMA_A.id);
    expect(stage.notice()).toEqual(kept('b.json', shown));
  });
});
