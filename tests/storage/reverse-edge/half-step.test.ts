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
  createWorld,
  type World,
} from './support';

function failS(world: World) {
  world.a.failWrite = (path) => path === world.sAbs;
}

/** The real chain: reversal, Save; C lands, S fails (autosave off). */
async function makeHalf(world: World) {
  reverse(world);
  failS(world);
  await world.open().persistence.save();
  expect(half(world)).toBe(true);
  expect(await direction(world)).toEqual({ from: 'orders', dir: 'backward', agree: false });
  world.a.writes.length = 0;
}

/** F1 of SSD-742c: reversal, save; C written, the stamp of C fails once. */
async function f1(world: World) {
  reverse(world);
  failStampOnce(world);
  await world.open().persistence.save();
  expect(flags(world).hasHalfSavedLink).toBe(true);
  expect(await direction(world)).toEqual({ from: 'orders', dir: 'backward', agree: false });
  world.a.afterWrite = null;
  world.a.failWrite = null;
  world.a.writes.length = 0;
}

describe('D: C written, S failed — the flag, the leave question without "Don\'t save", Save completes the pair', () => {
  it('L1 leave, autosave off: question with the flag; discard ignored (no write); cancel keeps the flag and both files', async () => {
    const world = await createWorld();

    await makeHalf(world);
    const b0 = await bytes(world);

    world.session.leave();
    await until(() => expect(leaveQ(world)).not.toBeNull());
    expect(leaveQ(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    world.session.answerLeave('discard');
    await settle();
    await settle();
    expect(leaveQ(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(world.a.writes).toEqual([]);
    world.session.answerLeave('cancel');
    await settle();
    expect(leaveQ(world)).toBeNull();
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(half(world)).toBe(true);
    expect(await bytes(world)).toEqual(b0);
  });

  it('L2 leave: Save fails again -> same question with the error; Save works -> S written, leaves, pair agrees, flag off', async () => {
    const world = await createWorld();

    await makeHalf(world);
    world.session.leave();
    await until(() => expect(leaveQ(world)).not.toBeNull());
    world.session.answerLeave('save');
    await until(() => expect(leaveQ(world)?.error ?? null).not.toBeNull());
    expect(leaveQ(world)).toMatchObject({ name: 'Orders', hasHalfSavedLink: true });
    world.session.answerLeave('discard');
    await settle();
    await settle();
    expect(leaveQ(world)).not.toBeNull();
    expect(world.onLeave).not.toHaveBeenCalled();
    world.a.failWrite = null;
    world.a.writes.length = 0;
    world.session.answerLeave('save');
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(rel(world, world.a.writes)).toContain('S');
    expect(await direction(world)).toEqual({ from: 'billing', dir: 'backward', agree: true });
  });

  it('L3 mirror (SSD-743): saved reversal, undo, C written back, S fails -> leave asks with the flag, discard ignored; Save -> leaves, agreed', async () => {
    const world = await createWorld();

    reverse(world);
    await world.open().persistence.save();
    expect(await direction(world)).toEqual({ from: 'billing', dir: 'backward', agree: true });
    world.open().store.getState().undo();
    failS(world);
    await world.open().persistence.save();
    expect(await direction(world)).toEqual({ from: 'billing', dir: 'forward', agree: false });
    world.session.leave();
    await until(() => expect(leaveQ(world)).not.toBeNull());
    expect(leaveQ(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    world.session.answerLeave('discard');
    await settle();
    await settle();
    expect(leaveQ(world)).not.toBeNull();
    expect(world.onLeave).not.toHaveBeenCalled();
    world.a.failWrite = null;
    world.session.answerLeave('save');
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('L4 select another schema with the flag: discard ignored, the schema stays; Save -> switches, agreed', async () => {
    const world = await createWorld({ other: true });

    await makeHalf(world);
    world.session.select(world.otherId!);
    await until(() => expect(leaveQ(world)).not.toBeNull());
    expect(leaveQ(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    world.session.answerLeave('discard');
    await settle();
    await settle();
    expect(world.open().schemaId).toBe(world.id);
    world.a.failWrite = null;
    world.session.answerLeave('save');
    await until(() => expect(world.open().schemaId).toBe(world.otherId));
    expect(await direction(world)).toEqual({ from: 'billing', dir: 'backward', agree: true });
  });

  it('L5 control: a plain edit with S failing (no linked step) -> the usual question, discard leaves', async () => {
    const world = await createWorld();

    world.open().store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
    failS(world);
    await world.open().persistence.save();
    expect(half(world)).toBe(false);
    world.session.leave();
    await until(() => expect(leaveQ(world)).not.toBeNull());
    expect(leaveQ(world)).toEqual({ name: 'Orders', error: null });
    world.session.answerLeave('discard');
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
  });
});

describe('E: SSD-748 C4 — the close guard over the real unsaved work', () => {
  it('C4 usual question (nothing on disk yet) -> Save writes C, S fails -> asked again WITH the flag; discard ignored', async () => {
    const world = await createWorld();

    reverse(world);
    failS(world);
    const guard = createCloseGuard({
      getWork: () => world.session.unsavedWork,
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
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'backward', agree: false });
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
    const world = await createWorld();

    reverse(world);
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: false,
      isDirty: false,
      disk: { from: 'billing', dir: 'backward', agree: true },
    });
    world.a.writes.length = 0;
    world.open().store.getState().undo();
    world.a.failWrite = (path) => path === world.sAbs;
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: true,
      hasUnsavedSchema: true,
      writes: ['C', 'project.json', 'FAIL S'],
      disk: { from: 'billing', dir: 'forward', agree: false },
    });
    world.a.failWrite = null;
    world.a.writes.length = 0;
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
      writes: ['S', 'project.json'],
      disk: { from: 'orders', dir: 'forward', agree: true },
    });
    const reopened = ok(await openProject(world.a, world.dir));

    expect(reopened.manifest.schemas.length).toBe(1);
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('D2 (no false flag): reverse -> Save -> undo -> Save, both good: flag false at every checkpoint, disk agrees each time', async () => {
    const world = await createWorld();
    const seen: unknown[] = [];

    reverse(world);
    seen.push(flags(world).hasHalfSavedLink);
    await world.open().persistence.save();
    seen.push(flags(world).hasHalfSavedLink, (await direction(world)).agree);
    world.open().store.getState().undo();
    seen.push(flags(world).hasHalfSavedLink);
    await world.open().persistence.save();
    seen.push(flags(world).hasHalfSavedLink, (await direction(world)).agree);
    expect(seen).toEqual([false, false, true, false, false, true]);
    expect(await snap(world)).toMatchObject({
      isDirty: false,
      disk: { from: 'orders', dir: 'forward' },
    });
  });
});

describe('E: SSD-742c F5 on the real disk through the session', () => {
  it('D1 (F5 +): F1 -> undo -> Save: writes [C, project.json], S bytes untouched, clean, saved; a second Save writes nothing', async () => {
    const world = await createWorld();
    const s0 = await fs.readFile(world.sAbs, 'utf8');

    await f1(world);
    world.open().store.getState().undo();
    // the undo makes C dirty (the disk holds the reversed C): the flag that the user sees before Save
    expect({
      isDirty: world.open().store.getState().isDirty,
      c: flags(world).hasUnsavedContracts,
      s: flags(world).hasUnsavedSchema,
    }).toEqual({ isDirty: true, c: true, s: false });
    await world.open().persistence.save();
    expect(await snap(world)).toEqual({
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
    expect(await fs.readFile(world.sAbs, 'utf8')).toBe(s0);
    world.a.writes.length = 0;
    const c1 = await fs.readFile(world.cAbs, 'utf8');

    await world.open().persistence.save();
    expect(rel(world, world.a.writes).filter((x) => x === 'C')).toEqual([]);
    expect(await fs.readFile(world.cAbs, 'utf8')).toBe(c1);
    expect(await fs.readFile(world.sAbs, 'utf8')).toBe(s0);
  });

  it('D2 (F5, repeated stamp failure): F1 -> undo -> Save with the stamp failing again -> pair agrees, half off, C still dirty; next Save records it', async () => {
    const world = await createWorld();
    const s0 = await fs.readFile(world.sAbs, 'utf8');

    await f1(world);
    world.open().store.getState().undo();
    failStampOnce(world);
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: true,
      isDirty: true,
      writes: ['C', 'FAIL project.json'],
      disk: { from: 'orders', dir: 'forward', agree: true },
    });
    expect((await snap(world)).lastError).not.toBeNull();
    world.a.afterWrite = null;
    world.a.failWrite = null;
    world.a.writes.length = 0;
    await world.open().persistence.save();
    expect(await snap(world)).toEqual({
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
    expect(await fs.readFile(world.sAbs, 'utf8')).toBe(s0);
  });

  it('D3 (F5 series): F1 -> undo -> redo -> Save: C first, then S; reversed pair agrees; clean', async () => {
    const world = await createWorld();

    await f1(world);
    world.open().store.getState().undo();
    world.open().store.getState().redo();
    expect(flags(world)).toMatchObject({
      hasHalfSavedLink: true,
      hasUnsavedLink: true,
      hasUnsavedContracts: true,
      hasUnsavedSchema: true,
    });
    await world.open().persistence.save();
    const snapshot = await snap(world);

    expect(snapshot.writes.indexOf('C')).toBeGreaterThanOrEqual(0);
    expect(snapshot.writes.indexOf('C')).toBeLessThan(snapshot.writes.indexOf('S'));
    expect(snapshot).toMatchObject({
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
    const world = await createWorld();
    const s0 = await fs.readFile(world.sAbs, 'utf8');
    const c0 = await fs.readFile(world.cAbs, 'utf8');

    reverse(world);
    let once = false;

    world.a.failWrite = (path) => {
      if (path === world.cAbs && !once) {
        once = true;

        return once;
      }

      return false;
    };

    await world.open().persistence.save();
    expect(rel(world, world.a.writes)).toEqual(['FAIL C']);
    expect(flags(world).hasHalfSavedLink).toBe(false);
    world.a.failWrite = null;
    world.open().store.getState().undo();
    expect({ ...flags(world), isDirty: world.open().store.getState().isDirty }).toEqual({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
    });
    expect(await fs.readFile(world.sAbs, 'utf8')).toBe(s0);
    expect(await fs.readFile(world.cAbs, 'utf8')).toBe(c0);
  });

  it('D5 (F5, autosave on): F1 -> undo -> the autosave by itself writes C back; S untouched; clean', async () => {
    const world = await createWorld({ autosave: true });
    const s0 = await fs.readFile(world.sAbs, 'utf8');

    reverse(world);
    failStampOnce(world);
    // the undo comes the moment the half flag appears (F1 recorded), before any retry can run
    let undone = false;
    const unsub = world.open().store.subscribe((st) => {
      if (st.hasHalfSavedLink && !undone) {
        undone = true;
        world.a.failWrite = null;
        world.a.afterWrite = null;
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
        expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
        expect({ ...flags(world), isDirty: world.open().store.getState().isDirty }).toEqual({
          hasHalfSavedLink: false,
          hasUnsavedLink: false,
          hasUnsavedSchema: false,
          hasUnsavedContracts: false,
          isDirty: false,
        });
      },
      { timeout: AUTOSAVE_DELAY_MS * 8, interval: 50 },
    );
    expect(await fs.readFile(world.sAbs, 'utf8')).toBe(s0);
  });

  it('X1: undo DURING a good C write (F2 path, no stamp failure) -> after a second Save the pair agrees', async () => {
    const world = await createWorld();

    reverse(world);
    world.a.afterWrite = (path) => {
      if (path === world.cAbs) {
        world.a.afterWrite = null;
        world.open().store.getState().undo();
      }
    };

    await world.open().persistence.save();
    world.a.writes.length = 0;
    await world.open().persistence.save();
    expect((await snap(world)).disk.agree).toBe(true);
  });

  it('X2: F1 -> undo -> redo -> undo -> Save with C file failing -> Save -> clean, saved, agreed', async () => {
    const world = await createWorld();

    await f1(world);
    const st = () => world.open().store.getState();

    st().undo();
    st().redo();
    st().undo();
    let once = false;

    world.a.failWrite = (path) => {
      if (path === world.cAbs && !once) {
        once = true;

        return once;
      }

      return false;
    };

    await world.open().persistence.save();
    world.a.failWrite = null;
    world.a.writes.length = 0;
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: false,
      isDirty: false,
      status: 'saved',
      disk: { agree: true },
    });
  });

  it('X3: F1 -> a plain contracts edit -> undo the edit -> undo the reversal -> Save -> clean, forward pair', async () => {
    const world = await createWorld();

    await f1(world);
    const st = () => world.open().store.getState();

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
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: false,
      isDirty: false,
      status: 'saved',
      disk: { from: 'orders', dir: 'forward', agree: true },
    });
  });
});
