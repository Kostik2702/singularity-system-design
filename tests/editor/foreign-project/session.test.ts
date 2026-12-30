// @vitest-environment node
// SSD-799 (tester): S-13, S-16, S-19, S-20, S-22, S-23, S-25 and S-26: what the person at the window can do when the
// folder holds another project, and when the own one is brought back. S-15, S-17 and S-21 are in
// tests/e2e/save/foreign-project.spec.ts, S-18 in create-dialog.test.tsx.
import { afterEach, describe, expect, it } from 'vitest';
import { listProjects } from '@/storage/projects';
import { Tap, X, Z, ok } from '@tests/storage/stale-project/support';
import {
  KINDS,
  MANIFEST,
  NEW_ID,
  XC,
  cleanup,
  treeOf,
} from '@tests/storage/foreign-project/support';
import { FORWARD, REVERSED, room, until } from './room';

afterEach(cleanup);
const MISMATCH = 'project_mismatch';
/** Longer than two autosaves (1 s each). */
const twoAutosaves = () => new Promise<void>((resolve) => setTimeout(resolve, 2300));
const BROKEN = '<<<<<<< HEAD\n{"was": "mine"}';

describe('S-13 contracts written at the moment of the swap are not taken for saved', () => {
  it.each([
    ['before the empty file is written', 'writeText', XC, 1],
    ['before the second reading of project.json', 'readText', MANIFEST, 2],
  ] as const)('the folder is swapped %s', async (_label, op, path, nth) => {
    const r = await room();

    await r.w.put(XC, BROKEN);
    const s = await r.start();

    await s.open().contracts.enter();
    expect(s.editor().contracts.kind).toBe('blocked');
    s.st.before(op, path, nth, r.swap);
    const refused = await s
      .open()
      .contracts.startOver()
      .then(
        () => 'done',
        (error: unknown) => s.codeOf(error),
      );

    expect(refused).toBe(MISMATCH);
    expect(s.editor().contracts.kind).toBe('blocked');
    await r.back();
    const copies = async () => (await r.w.names()).filter((n) => n.endsWith('.bak.json'));

    expect(await copies()).toHaveLength(1);
    expect(await s.open().contracts.startOver()).not.toBeNull();
    expect(s.editor().contracts.kind).toBe('ready');
    // the empty file of the refused start may get a copy of its own (G-18), the broken one has exactly one
    const kept = await Promise.all((await copies()).map((n) => r.w.get(`schemas/${n}`)));

    expect(kept.filter((content) => content === BROKEN)).toHaveLength(1);

    // the swap before the write left the broken file in place: its copy is taken again, not made anew
    if (op === 'writeText') {
      expect(kept).toHaveLength(1);
    }

    expect(JSON.parse(await r.w.get(XC))).toEqual({ formatVersion: 1, schemaId: X.id, edges: {} });
  });
});

describe('S-16 the question of a way out names the reason', () => {
  it.each(['the projects', 'Z'])('autosave on: the way to %s', async (where) => {
    const r = await room('memory', { autosave: true });
    const s = await r.start();

    await r.swap();
    s.move(40);

    if (where === 'Z') {
      s.session.select(Z.id);
    } else {
      s.session.leave();
    }

    const question = await s.asked();

    expect(s.codeOf(question.error)).toBe(MISMATCH);
    expect(question.hasHalfSavedLink ?? false).toBe(false);
    await r.intact();
  });

  it.each([true, false])('the window is closed, autosave %s', async (autosave) => {
    const r = await room('memory', { autosave });
    const s = await r.start();

    await r.swap();
    s.move(40);
    const closing = s.close();
    let state = await s.closing();

    if (!autosave) {
      expect(state.error).toBeNull();
      s.guard.answer('save');
      await until(() => expect(s.guard.getState().error).not.toBeNull());
      state = await s.closing();
    }

    expect(s.codeOf(state.error)).toBe(MISMATCH);
    expect(state.hasHalfSavedLink ?? false).toBe(false);
    await r.intact();
    s.guard.answer('cancel');
    await closing.done;
    expect(closing.stopped()).toBe(true);
    expect(s.editor().schema.layout.nodes.n_1).toMatchObject({ x: 40 });
  });
});

describe.each(KINDS)('S-19 the folder came back, nothing is opened anew: %s', (kind) => {
  it.each(['presses Save', 'moves one more node'])('the person %s', async (what) => {
    const r = await room(kind, { autosave: true });
    const s = await r.start();

    await s.open().contracts.enter();
    const files = Object.keys(await r.now()).sort();
    const list = s.list();

    await r.swap();
    s.move(40);
    s.retitle('edited');
    await until(() => expect(s.status()).toBe('error'));
    expect(s.failure()).toBe(MISMATCH);
    expect(s.editor().schema.layout.nodes.n_1).toMatchObject({ x: 40 });
    await r.intact();
    await r.back();

    if (what === 'presses Save') {
      await s.save();
    } else {
      s.move(55);
    }

    await until(() => expect(s.status()).toBe('saved'));
    expect(s.failure()).toBeNull();
    expect(s.session.unsavedWork.operationError()).toBeNull();
    expect(await r.nodeOnDisk()).toBe(what === 'presses Save' ? 40 : 55);
    expect(await r.titleOnDisk()).toBe('edited');
    expect(Object.keys(await r.now()).sort()).toEqual(files);
    expect(s.list()).toEqual(list);
    expect((await r.w.raw()).id).toBe('prj_1');
    expect(await treeOf(r.inner, r.inner.join(r.root, 'proj-new'))).toEqual(r.theirs);
    await r.w.healthy();
  });
});

describe.each(KINDS)('S-20 "Don\'t save" lets go and nothing is written after it: %s', (kind) => {
  it.each(['to the projects', 'and closes the window'])('the person goes %s', async (way) => {
    const r = await room(kind, { autosave: true });
    const s = await r.start();

    await r.swap();
    const old = await treeOf(r.inner, r.aside);

    s.move(40);

    if (way === 'to the projects') {
      s.session.leave();
      await s.asked();
      s.session.answerLeave('discard');
      await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
      s.session.dispose();
      const list = ok(await listProjects(new Tap(r.inner), r.root));
      const shown = list.map((p) => ('error' in p ? p.dir : p.manifest));

      expect(shown).toContainEqual(
        expect.objectContaining({
          id: NEW_ID,
          name: 'Proj',
          updatedAt: '2026-06-02T00:00:00.000Z',
        }),
      );
    } else {
      const closing = s.close();

      await s.closing();
      s.guard.answer('discard');
      await closing.done;
      expect(closing.stopped()).toBe(false);
    }

    await twoAutosaves();
    await r.intact();
    expect(await treeOf(r.inner, r.aside)).toEqual(old);
  });
});

describe('S-22 a refusal does not change the list of the window', () => {
  type Screen = Awaited<ReturnType<Awaited<ReturnType<typeof room>>['start']>>;
  const acts: Record<string, (s: Screen) => Promise<{ ok: boolean; error?: unknown }>> = {
    'creates W': (s) => s.session.create('w'),
    'renames Z': (s) => s.session.rename(Z.id, 'New'),
    'deletes Z': (s) => s.session.remove(Z.id),
  };

  it.each(Object.keys(acts))('the person %s', async (what) => {
    const r = await room();
    const s = await r.start();
    const list = s.list();

    await r.swap();
    expect(await acts[what]!(s)).toMatchObject({ ok: false, error: { code: MISMATCH } });
    expect(s.list()).toEqual(list);
    expect(s.open().schemaId).toBe(X.id);
    expect(s.status()).toBe('saved');
    await r.intact();
    s.session.leave();
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    expect(s.question()).toBeNull();
    await r.back();
    const again = await r.start();

    expect(again.list()).toEqual(list);
    expect(await acts[what]!(again)).toEqual({ ok: true });
    const names = (await r.w.entries()).map((e) => e.name);

    expect(names).toEqual(
      { 'creates W': ['x', 'z', 'w'], 'renames Z': ['x', 'New'], 'deletes Z': ['x'] }[what],
    );
  });
});

describe('a reversal and the folder of another project', () => {
  const reversed = async (autosave = false) => {
    const r = await room('memory', { autosave });
    const s = await r.start();

    await s.open().contracts.enter();
    expect(await r.pair()).toEqual(FORWARD);

    return { r, s };
  };

  /** The contracts and the date are written into the own folder, the schema is not yet. */
  const half = async (autosave = false) => {
    const { r, s } = await reversed(autosave);

    s.st.log = [];
    s.st.before('readText', MANIFEST, 3, r.swap);
    s.reverse();

    if (autosave) {
      await until(() => expect(s.status()).toBe('error'));
    } else {
      await s.save();
    }

    expect(s.st.log.map((c) => `${c.op} ${c.path.slice(r.dir.length + 1)}`)).toEqual([
      'readText project.json',
      'readBytes schemas/x.json',
      `writeText ${XC}`,
      'readText project.json',
      'writeText project.json',
      'readText project.json',
    ]);
    expect(s.status()).toBe('error');
    expect(s.failure()).toBe(MISMATCH);
    expect(s.editor().hasHalfSavedLink).toBe(true);
    await r.intact();

    return { r, s };
  };

  it('S-23 swapped before the save: not even half of it is written', async () => {
    const { r, s } = await reversed();

    s.reverse();
    await r.swap();
    await s.save();
    expect(s.status()).toBe('error');
    expect(s.editor().hasHalfSavedLink).toBe(false);
    expect(s.editor().schema.edges[0]!.from).toEqual({ node: 'n_2' });
    await r.intact();
    s.session.leave();
    const question = await s.asked();

    expect(question.hasHalfSavedLink ?? false).toBe(false);
    s.session.answerLeave('cancel');
    await until(() => expect(s.question()).toBeNull());
    await r.back();
    expect(await r.pair()).toEqual(FORWARD);
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await r.pair()).toEqual(REVERSED);
  });

  it('S-25 swapped between its halves: the folder comes back and the other half follows', async () => {
    const { r, s } = await half();

    // autosave off: the question is asked before a write is tried, the reason comes with "Save" (the lead, 27.12)
    s.session.leave();
    expect((await s.asked()).error).toBeNull();
    s.session.answerLeave('save');
    await until(() => expect(s.session.getSnapshot().notice).toEqual({ kind: 'unsaved' }));
    expect(s.failure()).toBe(MISMATCH);
    expect(s.onLeave).not.toHaveBeenCalled();
    s.session.leave();
    await s.asked();
    s.session.answerLeave('cancel');
    await until(() => expect(s.question()).toBeNull());
    expect(s.editor().schema.edges[0]!.from).toEqual({ node: 'n_2' });
    await r.back();
    // what lies there now is the half: the contracts turned, the schema not
    expect(await r.pair()).toEqual({ from: 'n_1', side: { to: 'A' } });
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await r.pair()).toEqual(REVERSED);
    s.session.leave();
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    expect(s.question()).toBeNull();
  });

  it('S-25 the half is not forgotten: the own folder came back and cannot be written', async () => {
    const { r, s } = await half();

    await r.back();
    s.st.break('writeText', X.file);
    await s.save();
    expect(s.failure()).toBe('io');
    s.session.leave();
    expect((await s.asked()).hasHalfSavedLink).toBe(true);
    s.session.answerLeave('discard');
    expect(s.onLeave).not.toHaveBeenCalled();
    expect(s.question()).not.toBeNull();
  });

  it.each(['to the projects', 'and closes the window', 'to Z'])(
    'S-26 half of it does not lock the person in: the way out %s',
    async (way) => {
      const { r, s } = await half();

      if (way === 'and closes the window') {
        const closing = s.close();
        const state = await s.closing();

        expect(state.hasHalfSavedLink ?? false).toBe(false);
        // the reason is told once "Save" was tried under the question: a decision of the lead (27.12)
        s.guard.answer('save');
        await until(() => expect(s.guard.getState().error).not.toBeNull());
        expect(s.codeOf((await s.closing()).error)).toBe(MISMATCH);
        expect(s.guard.getState().hasHalfSavedLink ?? false).toBe(false);
        s.guard.answer('discard');
        await closing.done;
        expect(closing.stopped()).toBe(false);
      } else {
        if (way === 'to Z') {
          s.session.select(Z.id);
        } else {
          s.session.leave();
        }

        const question = await s.asked();

        expect(question.hasHalfSavedLink ?? false).toBe(false);
        s.session.answerLeave('discard');

        if (way === 'to Z') {
          await until(() => expect(s.question()).toBeNull());
        } else {
          await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
        }
      }

      await twoAutosaves();
      await r.intact();
    },
  );

  it('S-26 autosave on: the question has the reason at once and lets go', async () => {
    const { r, s } = await half(true);

    s.session.leave();
    const question = await s.asked();

    expect(s.codeOf(question.error)).toBe(MISMATCH);
    expect(question.hasHalfSavedLink ?? false).toBe(false);
    s.session.answerLeave('discard');
    await until(() => expect(s.onLeave).toHaveBeenCalledTimes(1));
    await twoAutosaves();
    await r.intact();
  });
});
