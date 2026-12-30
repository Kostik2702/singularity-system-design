// SSD-733 D + E: half of a linked step on the REAL disk through createProjectSession (С-27, FR-99, SSD-743).
// Transferred without changing the oracles: SSD-749 D1/D2 (ssd749-session-disk), SSD-742c D1–D5 and X1–X3
// (ssd742c-session-disk), SSD-748 C4 (ssd748-leave-half). New: L-cases of the leave question over the real chain
// and the mirror case (SSD-743) at the leave question.
import { promises as fs } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AUTOSAVE_DELAY_MS } from '@/editor/persistence/persistence';
import { openProject } from '@/storage/projects';
import { createCloseGuard } from '@/app/close-guard';
import {
  bytes,
  direction,
  failStampOnce,
  flags,
  half,
  leaveQ,
  ok,
  rel,
  reverse,
  settle,
  snap,
  until,
  world,
  type World,
} from './support';

const failS = (w: World) => {
  w.a.failWrite = (p) => p === w.sAbs;
};

/** The real chain: reversal, Save; C lands, S fails (autosave off). */
async function makeHalf(w: World) {
  reverse(w);
  failS(w);
  await w.open().persistence.save();
  expect(half(w)).toBe(true);
  expect(await direction(w)).toEqual({ from: 'orders', dir: 'backward', agree: false });
  w.a.writes.length = 0;
}

/** F1 of SSD-742c: reversal, save; C written, the stamp of C fails once. */
async function f1(w: World) {
  reverse(w);
  failStampOnce(w);
  await w.open().persistence.save();
  expect(flags(w).hasHalfSavedLink).toBe(true);
  expect(await direction(w)).toEqual({ from: 'orders', dir: 'backward', agree: false });
  w.a.afterWrite = null;
  w.a.failWrite = null;
  w.a.writes.length = 0;
}

describe('D: C written, S failed — the flag, the leave question without "Don\'t save", Save completes the pair', () => {
  it('L1 leave, autosave off: question with the flag; discard ignored (no write); cancel keeps the flag and both files', async () => {
    const w = await world();

    await makeHalf(w);
    const b0 = await bytes(w);

    w.session.leave();
    await until(() => expect(leaveQ(w)).not.toBeNull());
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    w.session.answerLeave('discard');
    await settle();
    await settle();
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    expect(w.onLeave).not.toHaveBeenCalled();
    expect(w.a.writes).toEqual([]);
    w.session.answerLeave('cancel');
    await settle();
    expect(leaveQ(w)).toBeNull();
    expect(w.onLeave).not.toHaveBeenCalled();
    expect(half(w)).toBe(true);
    expect(await bytes(w)).toEqual(b0);
  });

  it('L2 leave: Save fails again -> same question with the error; Save works -> S written, leaves, pair agrees, flag off', async () => {
    const w = await world();

    await makeHalf(w);
    w.session.leave();
    await until(() => expect(leaveQ(w)).not.toBeNull());
    w.session.answerLeave('save');
    await until(() => expect(leaveQ(w)?.error ?? null).not.toBeNull());
    expect(leaveQ(w)).toMatchObject({ name: 'Orders', hasHalfSavedLink: true });
    w.session.answerLeave('discard');
    await settle();
    await settle();
    expect(leaveQ(w)).not.toBeNull();
    expect(w.onLeave).not.toHaveBeenCalled();
    w.a.failWrite = null;
    w.a.writes.length = 0;
    w.session.answerLeave('save');
    await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(rel(w, w.a.writes)).toContain('S');
    expect(await direction(w)).toEqual({ from: 'billing', dir: 'backward', agree: true });
  });

  it('L3 mirror (SSD-743): saved reversal, undo, C written back, S fails -> leave asks with the flag, discard ignored; Save -> leaves, agreed', async () => {
    const w = await world();

    reverse(w);
    await w.open().persistence.save();
    expect(await direction(w)).toEqual({ from: 'billing', dir: 'backward', agree: true });
    w.open().store.getState().undo();
    failS(w);
    await w.open().persistence.save();
    expect(await direction(w)).toEqual({ from: 'billing', dir: 'forward', agree: false });
    w.session.leave();
    await until(() => expect(leaveQ(w)).not.toBeNull());
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    w.session.answerLeave('discard');
    await settle();
    await settle();
    expect(leaveQ(w)).not.toBeNull();
    expect(w.onLeave).not.toHaveBeenCalled();
    w.a.failWrite = null;
    w.session.answerLeave('save');
    await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(w)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('L4 select another schema with the flag: discard ignored, the schema stays; Save -> switches, agreed', async () => {
    const w = await world({ other: true });

    await makeHalf(w);
    w.session.select(w.otherId!);
    await until(() => expect(leaveQ(w)).not.toBeNull());
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    w.session.answerLeave('discard');
    await settle();
    await settle();
    expect(w.open().schemaId).toBe(w.id);
    w.a.failWrite = null;
    w.session.answerLeave('save');
    await until(() => expect(w.open().schemaId).toBe(w.otherId));
    expect(await direction(w)).toEqual({ from: 'billing', dir: 'backward', agree: true });
  });

  it('L5 control: a plain edit with S failing (no linked step) -> the usual question, discard leaves', async () => {
    const w = await world();

    w.open().store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
    failS(w);
    await w.open().persistence.save();
    expect(half(w)).toBe(false);
    w.session.leave();
    await until(() => expect(leaveQ(w)).not.toBeNull());
    expect(leaveQ(w)).toEqual({ name: 'Orders', error: null });
    w.session.answerLeave('discard');
    await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
  });
});

describe('E: SSD-748 C4 — the close guard over the real unsaved work', () => {
  it('C4 usual question (nothing on disk yet) -> Save writes C, S fails -> asked again WITH the flag; discard ignored', async () => {
    const w = await world();

    reverse(w);
    failS(w);
    const guard = createCloseGuard({
      getWork: () => w.session.unsavedWork,
      isAutosaveOn: () => false,
    });
    const event = { preventDefault: vi.fn() };
    const done = guard.onCloseRequest(event);

    await until(() => expect(guard.getState().open).toBe(true));
    // nothing written yet: the halves agree, the usual three answers are right here
    expect(guard.getState()).toEqual({ open: true, isBusy: false, error: null });
    guard.answer('save');
    // the re-ask is the one with the error of the failed save (the first question had none)
    await until(() => expect(guard.getState().error).not.toBeNull());
    expect(guard.getState()).toMatchObject({ open: true, isBusy: false });
    expect(guard.getState().hasHalfSavedLink).toBe(true);
    expect(await direction(w)).toEqual({ from: 'orders', dir: 'backward', agree: false });
    guard.answer('discard');
    await settle();
    expect(guard.getState().open).toBe(true);
    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalled();
  });
});

describe('E: SSD-749 symmetric half flag on the real disk', () => {
  it('D1 (crit 1, M5): saved reversal, undo, Save: C written back, S fails -> flag true, disk disagrees; next Save writes S, agreed, flag false; reopen agrees', async () => {
    const w = await world();

    reverse(w);
    await w.open().persistence.save();
    expect(await snap(w)).toMatchObject({
      hasHalfSavedLink: false,
      isDirty: false,
      disk: { from: 'billing', dir: 'backward', agree: true },
    });
    w.a.writes.length = 0;
    w.open().store.getState().undo();
    w.a.failWrite = (p) => p === w.sAbs;
    await w.open().persistence.save();
    expect(await snap(w)).toMatchObject({
      hasHalfSavedLink: true,
      hasUnsavedSchema: true,
      writes: ['C', 'project.json', 'FAIL S'],
      disk: { from: 'billing', dir: 'forward', agree: false },
    });
    w.a.failWrite = null;
    w.a.writes.length = 0;
    await w.open().persistence.save();
    expect(await snap(w)).toMatchObject({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
      writes: ['S', 'project.json'],
      disk: { from: 'orders', dir: 'forward', agree: true },
    });
    const reopened = ok(await openProject(w.a, w.dir));

    expect(reopened.manifest.schemas.length).toBe(1);
    expect(await direction(w)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('D2 (no false flag): reverse -> Save -> undo -> Save, both good: flag false at every checkpoint, disk agrees each time', async () => {
    const w = await world();
    const seen: unknown[] = [];

    reverse(w);
    seen.push(flags(w).hasHalfSavedLink);
    await w.open().persistence.save();
    seen.push(flags(w).hasHalfSavedLink, (await direction(w)).agree);
    w.open().store.getState().undo();
    seen.push(flags(w).hasHalfSavedLink);
    await w.open().persistence.save();
    seen.push(flags(w).hasHalfSavedLink, (await direction(w)).agree);
    expect(seen).toEqual([false, false, true, false, false, true]);
    expect(await snap(w)).toMatchObject({
      isDirty: false,
      disk: { from: 'orders', dir: 'forward' },
    });
  });
});

describe('E: SSD-742c F5 on the real disk through the session', () => {
  it('D1 (F5 +): F1 -> undo -> Save: writes [C, project.json], S bytes untouched, clean, saved; a second Save writes nothing', async () => {
    const w = await world();
    const s0 = await fs.readFile(w.sAbs, 'utf8');

    await f1(w);
    w.open().store.getState().undo();
    // the undo makes C dirty (the disk holds the reversed C): the flag that the user sees before Save
    expect({
      isDirty: w.open().store.getState().isDirty,
      c: flags(w).hasUnsavedContracts,
      s: flags(w).hasUnsavedSchema,
    }).toEqual({ isDirty: true, c: true, s: false });
    await w.open().persistence.save();
    expect(await snap(w)).toEqual({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
      status: 'saved',
      lastError: null,
      writes: ['C', 'project.json'],
      disk: { from: 'orders', dir: 'forward', agree: true },
    });
    expect(await fs.readFile(w.sAbs, 'utf8')).toBe(s0);
    w.a.writes.length = 0;
    const c1 = await fs.readFile(w.cAbs, 'utf8');

    await w.open().persistence.save();
    expect(rel(w, w.a.writes).filter((x) => x === 'C')).toEqual([]);
    expect(await fs.readFile(w.cAbs, 'utf8')).toBe(c1);
    expect(await fs.readFile(w.sAbs, 'utf8')).toBe(s0);
  });

  it('D2 (F5, repeated stamp failure): F1 -> undo -> Save with the stamp failing again -> pair agrees, half off, C still dirty; next Save records it', async () => {
    const w = await world();
    const s0 = await fs.readFile(w.sAbs, 'utf8');

    await f1(w);
    w.open().store.getState().undo();
    failStampOnce(w);
    await w.open().persistence.save();
    expect(await snap(w)).toMatchObject({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: true,
      isDirty: true,
      writes: ['C', 'FAIL project.json'],
      disk: { from: 'orders', dir: 'forward', agree: true },
    });
    expect((await snap(w)).lastError).not.toBeNull();
    w.a.afterWrite = null;
    w.a.failWrite = null;
    w.a.writes.length = 0;
    await w.open().persistence.save();
    expect(await snap(w)).toEqual({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
      status: 'saved',
      lastError: null,
      writes: ['C', 'project.json'],
      disk: { from: 'orders', dir: 'forward', agree: true },
    });
    expect(await fs.readFile(w.sAbs, 'utf8')).toBe(s0);
  });

  it('D3 (F5 series): F1 -> undo -> redo -> Save: C first, then S; reversed pair agrees; clean', async () => {
    const w = await world();

    await f1(w);
    w.open().store.getState().undo();
    w.open().store.getState().redo();
    expect(flags(w)).toMatchObject({
      hasHalfSavedLink: true,
      hasUnsavedLink: true,
      hasUnsavedContracts: true,
      hasUnsavedSchema: true,
    });
    await w.open().persistence.save();
    const s = await snap(w);

    expect(s.writes.indexOf('C')).toBeGreaterThanOrEqual(0);
    expect(s.writes.indexOf('C')).toBeLessThan(s.writes.indexOf('S'));
    expect(s).toMatchObject({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
      status: 'saved',
      lastError: null,
      disk: { from: 'billing', dir: 'backward', agree: true },
    });
  });

  it('D4 (negative): the C FILE write fails (nothing on disk) -> undo leaves everything clean, no flag, disk untouched', async () => {
    const w = await world();
    const s0 = await fs.readFile(w.sAbs, 'utf8');
    const c0 = await fs.readFile(w.cAbs, 'utf8');

    reverse(w);
    let once = false;

    w.a.failWrite = (p) => (p === w.cAbs && !once ? (once = true) : false);
    await w.open().persistence.save();
    expect(rel(w, w.a.writes)).toEqual(['FAIL C']);
    expect(flags(w).hasHalfSavedLink).toBe(false);
    w.a.failWrite = null;
    w.open().store.getState().undo();
    expect({ ...flags(w), isDirty: w.open().store.getState().isDirty }).toEqual({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
    });
    expect(await fs.readFile(w.sAbs, 'utf8')).toBe(s0);
    expect(await fs.readFile(w.cAbs, 'utf8')).toBe(c0);
  });

  it('D5 (F5, autosave on): F1 -> undo -> the autosave by itself writes C back; S untouched; clean', async () => {
    const w = await world({ autosave: true });
    const s0 = await fs.readFile(w.sAbs, 'utf8');

    reverse(w);
    failStampOnce(w);
    // the undo comes the moment the half flag appears (F1 recorded), before any retry can run
    let undone = false;
    const unsub = w.open().store.subscribe((st) => {
      if (st.hasHalfSavedLink && !undone) {
        undone = true;
        w.a.failWrite = null;
        w.a.afterWrite = null;
        st.undo();
      }
    });

    await vi.waitFor(() => expect(undone).toBe(true), {
      timeout: AUTOSAVE_DELAY_MS * 6,
      interval: 20,
    });
    unsub();
    await vi.waitFor(
      async () => {
        expect(await direction(w)).toEqual({ from: 'orders', dir: 'forward', agree: true });
        expect({ ...flags(w), isDirty: w.open().store.getState().isDirty }).toEqual({
          hasHalfSavedLink: false,
          hasUnsavedLink: false,
          hasUnsavedSchema: false,
          hasUnsavedContracts: false,
          isDirty: false,
        });
      },
      { timeout: AUTOSAVE_DELAY_MS * 8, interval: 50 },
    );
    expect(await fs.readFile(w.sAbs, 'utf8')).toBe(s0);
  });

  it('X1: undo DURING a good C write (F2 path, no stamp failure) -> after a second Save the pair agrees', async () => {
    const w = await world();

    reverse(w);
    w.a.afterWrite = (p) => {
      if (p === w.cAbs) {
        w.a.afterWrite = null;
        w.open().store.getState().undo();
      }
    };

    await w.open().persistence.save();
    w.a.writes.length = 0;
    await w.open().persistence.save();
    expect((await snap(w)).disk.agree).toBe(true);
  });

  it('X2: F1 -> undo -> redo -> undo -> Save with C file failing -> Save -> clean, saved, agreed', async () => {
    const w = await world();

    await f1(w);
    const st = () => w.open().store.getState();

    st().undo();
    st().redo();
    st().undo();
    let once = false;

    w.a.failWrite = (p) => (p === w.cAbs && !once ? (once = true) : false);
    await w.open().persistence.save();
    w.a.failWrite = null;
    w.a.writes.length = 0;
    await w.open().persistence.save();
    expect(await snap(w)).toMatchObject({
      hasHalfSavedLink: false,
      isDirty: false,
      status: 'saved',
      disk: { agree: true },
    });
  });

  it('X3: F1 -> a plain contracts edit -> undo the edit -> undo the reversal -> Save -> clean, forward pair', async () => {
    const w = await world();

    await f1(w);
    const st = () => w.open().store.getState();

    expect(
      st().dispatch({
        type: 'setContractValue',
        edgeId: 'in',
        contractId: 'b',
        path: ['title'],
        value: 'T1',
      } as never),
    ).toMatchObject({ ok: true });
    st().undo();
    st().undo();
    await w.open().persistence.save();
    expect(await snap(w)).toMatchObject({
      hasHalfSavedLink: false,
      isDirty: false,
      status: 'saved',
      disk: { from: 'orders', dir: 'forward', agree: true },
    });
  });
});
