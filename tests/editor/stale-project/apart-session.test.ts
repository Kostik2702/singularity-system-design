// @vitest-environment node
// SSD-835 (tester): FR-20 below the screen: the button of the bar with loaded contracts and no edit (S-12, rows 1 and
// 2), and what `saveSchema(…, { shouldWriteOnlyMissing })` may touch (G-44):
// the own file of X on the disk is never replaced.
import { describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/project';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { contractsFileOf, saveSchema } from '@/storage/projects';
import {
  X,
  Z,
  at,
  contractsOf,
  memoryWorld,
  schemaOf,
  text,
} from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { XC, stage, until } from './stage';

const out = async (w: World) => {
  const [sheet, contracts] = [await w.get(X.file), (await w.has(XC)) ? await w.get(XC) : null];

  await w.edit((all) => all.filter((e) => e.id !== X.id));
  await w.remove(X.file);

  if (contracts !== null) {
    await w.remove(XC);
  }

  return { sheet, contracts };
};

describe('S-12: loaded contracts, no edit: «Сохранить схему» writes both files', () => {
  it.each([true, false])('autosave %s', async (autosave) => {
    const s = await stage({ autosave });

    await s.open().contracts.enter();
    const { contracts } = await out(s.w);

    expect((await s.session.rename(Z.id, 'zed')).ok).toBe(true);
    expect(isLostBarShown(s.session.getSnapshot(), autosave)).toBe(true);
    s.session.saveLost();
    await until(() => expect(s.status()).toBe('saved'));
    await until(async () => expect(await s.w.has(XC)).toBe(true));
    expect(JSON.parse(await s.w.get(XC))).toEqual(JSON.parse(contracts!));
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    const { returned, removed } = s.session.getSnapshot();

    expect([returned, [...removed]]).toEqual([[], []]);
    // the next loss, with an edit, is told
    await out(s.w);
    s.move(77);
    await s.save();
    expect(s.session.getSnapshot().returned).toEqual([X.id]);
  });
});

describe('G-44: `onlyGone`', () => {
  const mine = schemaOf(X.id, X.name, 'of the window');
  const theirs = text(schemaOf(X.id, X.name, 'of the disk'));
  const call = async (prepare: (w: World) => Promise<unknown>, onlyGone = true) => {
    const w = await memoryWorld();
    const { st, project } = await w.open();

    await prepare(w);
    const before = await w.snap();

    return {
      w,
      st,
      project,
      before,
      run: (p: Project = project) =>
        saveSchema({ adapter: st, project: p }, mine, { ...at, shouldWriteOnlyMissing: onlyGone }),
    };
  };

  const drop = (w: World) => w.edit((all) => all.filter((e) => e.id !== X.id));

  it('X is on the disk with other content: nothing is written', async () => {
    const s = await call((w) => w.put(X.file, theirs));

    expect((await s.run()).ok).toBe(true);
    expect(await s.w.snap()).toEqual(s.before);
    // the control: without the option the same call writes
    const c = await call((w) => w.put(X.file, theirs), false);

    expect((await c.run()).ok).toBe(true);
    expect(await c.w.snap()).not.toEqual(c.before);
  });
  it('X came back under another file name: that file stays, one entry', async () => {
    const s = await call(async (w) => {
      await w.remove(X.file);
      await w.put('schemas/x-9.json', theirs);
      await w.edit((all) =>
        all.map((e) => (e.id === X.id ? { ...e, file: 'schemas/x-9.json' } : e)),
      );
    });

    expect((await s.run()).ok).toBe(true);
    expect(await s.w.snap()).toEqual(s.before);
  });
  it('X comes back under another file name between the two reads of project.json: that file stays', async () => {
    const s = await call(async (w) => {
      await drop(w);
      await w.remove(X.file);
    });

    s.st.before('readText', 'project.json', 2, async () => {
      await s.w.put('schemas/x-9.json', theirs);
      await s.w.edit((all) => [{ id: X.id, name: X.name, file: 'schemas/x-9.json' }, ...all]);
    });
    expect((await s.run()).ok).toBe(true);
    expect(await s.w.get('schemas/x-9.json')).toBe(theirs);
    expect((await s.w.entries()).filter((e) => e.id === X.id).map((e) => e.file)).toEqual([
      'schemas/x-9.json',
    ]);
    await s.w.healthy();
  });
  it('X comes back under its own name after the write of the sheet: that file stays', async () => {
    const s = await call(async (w) => {
      await drop(w);
      await w.remove(X.file);
    });

    s.st.before('readText', 'project.json', 2, async () => {
      await s.w.put(X.file, theirs);
      await s.w.edit((all) => [{ id: X.id, name: X.name, file: X.file }, ...all]);
    });
    expect((await s.run()).ok).toBe(true);
    expect(await s.w.get(X.file)).toBe(theirs);
    await s.w.healthy();
  });
  it.each(['gone with its entry', 'the entry is there'])(
    'the file is not: %s: it is written',
    async (what) => {
      const s = await call(async (w) => {
        await w.remove(X.file);

        if (what.startsWith('gone')) {
          await drop(w);
        }
      });

      expect(await s.run()).toMatchObject({
        ok: true,
        ...(what.startsWith('gone') ? { isLost: true } : {}),
      });
      expect(await s.w.markIn(X.id)).toBe('of the window');
      await s.w.healthy();
    },
  );
  it('project.json cannot be read: a refusal; an own file stays', async () => {
    const s = await call(async (w) => {
      await w.put(X.file, theirs);
      await w.put('project.json', '<<<<<<< HEAD');
    });

    expect(await s.run()).toMatchObject({ ok: false, error: { code: 'manifest_unreadable' } });
    expect(await s.w.snap()).toEqual(s.before);
  });
  it('another schema lies at the path of X: it stays, X goes beside', async () => {
    const other = text(schemaOf('sch_w', 'W', 'of W'));
    const s = await call(async (w) => {
      await w.put(X.file, other);
      await w.put(contractsFileOf(X.file), text(contractsOf('sch_w')));
      await w.edit((all) => [
        ...all.filter((e) => e.id !== X.id),
        { id: 'sch_w', name: 'W', file: X.file },
      ]);
    });

    expect(await s.run()).toMatchObject({ ok: true, isLost: true });
    expect(await s.w.get(X.file)).toBe(other);
    expect(await s.w.fileOf(X.id)).toBe('schemas/x-2.json');
    await s.w.healthy();
  });
});
