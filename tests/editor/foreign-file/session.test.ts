// SSD-790 (tester): S-4, S-5, S-6 (two deletions at once) and S-8 on the session of a project over a storage in memory.
// The files are changed past the window after it has opened the project. Expectations are those of the scenarios.
import { describe, expect, it, vi } from 'vitest';
import type { EditorNotice } from '../../../src/common/types/features/editor/screen-notices';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { deferred } from '../../../src/features/app-context/test-support';
import type { World } from '../../storage/stale-project/support';
import { A, B, D, broken, contracts, shop, whole } from '../../storage/foreign-file/support';

const PATH = '/work/proj/schemas/a.json';
const until = (check: () => void) => vi.waitFor(check, { timeout: 6000, interval: 5 });

async function start(prepare?: (w: World) => Promise<unknown>) {
  const w = await shop();

  await prepare?.(w);
  const { st, project } = await w.open();
  const session = createProjectSession({
    storage: st,
    initial: project,
    getAutosave: () => false,
    onLeave: vi.fn(),
  });

  session.start();
  const openId = () => session.getSnapshot().session?.schemaId ?? null;

  await until(() => expect(openId()).toBe(A.id));

  return {
    w,
    st,
    session,
    openId,
    notice: () => session.getSnapshot().notice,
    async choose(id: string) {
      session.select(id);
      await until(() => expect(openId()).toBe(id));
    },
    list: () => session.getSnapshot().project.manifest.schemas.map((e) => e.id),
    remove: (id: string) => session.remove(id),
  };
}

const kept = (file = 'b.json', owner = 'Оплата'): EditorNotice => ({
  kind: 'deletedFileKept',
  name: 'Заказы',
  ownerId: B.id,
  owner,
  path: PATH,
  file,
});

type Prep = (w: World) => Promise<unknown>;
const copyB: Prep = async (w) => w.put(A.file, await w.get(B.file));
const swap: Prep = (w) => w.swap(A.file, B.file);
const without =
  (id: string): Prep =>
  (w) =>
    w.edit((e) => e.filter((x) => x.id !== id));

describe('S-4: after A is deleted the message is about the file that was left', () => {
  it.each<[string, Prep, string, string | null]>([
    ['a is a copy of b', copyB, A.id, B.id],
    ['a is a broken B', (w) => w.put(A.file, broken(B.id, B.name)), D.id, D.id],
    ['a and b swapped, A open', swap, A.id, null],
    ['b.json moved over a.json', (w) => w.move(B.file, A.file), A.id, null],
    ['a and b swapped, D open', swap, D.id, D.id],
    [
      'a is a copy of b, the record of B removed',
      async (w) => {
        await copyB(w);
        await without(B.id)(w);
      },
      D.id,
      D.id,
    ],
  ])('%s', async (_name, prepare, open, after) => {
    const s = await start();

    if (open !== A.id) {
      await s.choose(open);
    }

    await prepare(s.w);
    const left = await s.w.get(A.file);

    expect(await s.remove(A.id)).toEqual({ ok: true });
    expect(s.notice()).toEqual(kept());
    expect(s.openId()).toBe(after);
    expect(await s.w.get(A.file)).toBe(left);
    expect(s.list()).not.toContain(A.id);
  });
});

describe('S-5: no message', () => {
  it.each<[string, Prep, string | null]>([
    ['files in place', async () => undefined, null],
    ['a whole outsider', (w) => w.put(A.file, whole('sch_z', 'Чужая')), null],
    ['contracts of B at the place of a.json', (w) => w.put(A.file, contracts(B.id)), 'kept'],
    [
      'contracts of B beside a.json',
      (w) => w.put('schemas/a.contracts.json', contracts(B.id)),
      null,
    ],
    [
      'another window deleted A and gave a.json to B',
      async (w) => {
        await w.put(A.file, whole(B.id, B.name));
        await w.edit((e) =>
          e.filter((x) => x.id !== A.id).map((x) => (x.id === B.id ? { ...x, file: A.file } : x)),
        );
      },
      'kept',
    ],
    [
      'B record and b.json removed outside',
      async (w) => {
        await w.put(A.file, whole(B.id, B.name));
        await without(B.id)(w);
        await w.remove(B.file);
      },
      'kept',
    ],
  ])('%s', async (_name, prepare, left) => {
    const s = await start();

    await s.choose(D.id);
    await prepare(s.w);
    const content = (await s.w.has(A.file)) ? await s.w.get(A.file) : null;

    expect(await s.remove(A.id)).toEqual({ ok: true });
    expect(s.notice()).toBeNull();
    expect(s.list()).not.toContain(A.id);

    if (left === null) {
      expect(await s.w.has(A.file)).toBe(false);
    } else {
      expect(await s.w.get(A.file)).toBe(content);
    }
  });
  it('the removal of a.json fails', async () => {
    const s = await start();

    await s.choose(D.id);
    s.st.break('remove', A.file);
    await s.remove(A.id);
    expect(s.notice()).toBeNull();
    expect(await s.w.has(A.file)).toBe(true);
  });
});

describe('S-6: the owner deleted right after', () => {
  it('B confirmed while A was being deleted: no message is left', async () => {
    const s = await start();

    await s.choose(D.id);
    await swap(s.w);
    const gate = deferred();

    s.st.before('writeText', 'project.json', 1, () => gate.promise);
    const first = s.remove(A.id);
    const second = s.remove(B.id);

    gate.release();
    await Promise.all([first, second]);
    expect(s.list()).toEqual([D.id]);
    expect(s.notice()).toBeNull();
  });
});

describe('S-8: the name to give back and the title of the owner', () => {
  it('different folders: the path of project.json', async () => {
    const s = await start(async (w) => {
      await w.inner.mkdir(w.path('schemas/sub'));
      await w.move(B.file, 'schemas/sub/b.json');
      await w.edit((e) => e.map((x) => (x.id === B.id ? { ...x, file: 'schemas/sub/b.json' } : x)));
    });

    await s.choose(D.id);
    await s.w.swap(A.file, 'schemas/sub/b.json');
    await s.remove(A.id);
    expect(s.notice()).toEqual(kept('schemas/sub/b.json'));
  });
  it.each([
    ['blank in project.json after the opening', '   ', 'b'],
    ['renamed in project.json after the opening', 'Новое', 'Новое'],
  ])('%s', async (_name, name, shown) => {
    const s = await start();

    await s.choose(D.id);
    await swap(s.w);
    await s.w.edit((e) => e.map((x) => (x.id === B.id ? { ...x, name } : x)));
    await s.remove(A.id);
    expect(s.notice()).toEqual(kept('b.json', shown));
  });
});
