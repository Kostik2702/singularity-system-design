// Half of a linked step on the real disk through createProjectSession: what is saved, told and asked on leaving when
// one of the schema and contracts files is written and the other is not, in both directions.
import { promises as fs } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AUTOSAVE_DELAY_MS } from '@/editor/persistence/persistence';
import { openProject } from '@/storage/projects';
import { createCloseGuard } from '@/app/close-guard';
import { nextTask } from '@/storage/testing/tasks';
import { unwrap } from '@/storage/testing/results';
import {
  bytes,
  direction,
  failStampOnce,
  flags,
  half,
  leaveQuestionOf,
  relativePaths,
  reverse,
  snap,
  until,
  createWorld,
  type World,
} from './support';

function failSchema(world: World) {
  world.adapter.failWrite = (path) => path === world.schemaAbsolutePath;
}

/** The real chain: reversal, Save; the contracts land, the schema fails (autosave off). */
async function makeHalf(world: World) {
  reverse(world);
  failSchema(world);
  await world.open().persistence.save();
  expect(half(world)).toBe(true);
  expect(await direction(world)).toEqual({ from: 'orders', dir: 'backward', agree: false });
  world.adapter.writes.length = 0;
}

/** Reversal and save: the contracts are written, their stamp fails once */
async function reverseAndFailStamp(world: World) {
  reverse(world);
  failStampOnce(world);
  await world.open().persistence.save();
  expect(flags(world).hasHalfSavedLink).toBe(true);
  expect(await direction(world)).toEqual({ from: 'orders', dir: 'backward', agree: false });
  world.adapter.afterWrite = null;
  world.adapter.failWrite = null;
  world.adapter.writes.length = 0;
}

describe('contracts written, schema failed — the flag, the leave question without "Don\'t save", Save completes the pair', () => {
  it('leave, autosave off: question with the flag; discard ignored (no write); cancel keeps the flag and both files', async () => {
    const world = await createWorld();

    await makeHalf(world);
    const bytesBefore = await bytes(world);

    world.session.leave();
    await until(() => expect(leaveQuestionOf(world)).not.toBeNull());
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    world.session.answerLeave('discard');
    await nextTask();
    await nextTask();
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(world.adapter.writes).toEqual([]);
    world.session.answerLeave('cancel');
    await nextTask();
    expect(leaveQuestionOf(world)).toBeNull();
    expect(world.onLeave).not.toHaveBeenCalled();
    expect(half(world)).toBe(true);
    expect(await bytes(world)).toEqual(bytesBefore);
  });

  it('leave: Save fails again → same question with the error; Save works → schema written, leaves, pair agrees, flag off', async () => {
    const world = await createWorld();

    await makeHalf(world);
    world.session.leave();
    await until(() => expect(leaveQuestionOf(world)).not.toBeNull());
    world.session.answerLeave('save');
    await until(() => expect(leaveQuestionOf(world)?.error ?? null).not.toBeNull());
    expect(leaveQuestionOf(world)).toMatchObject({ name: 'Orders', hasHalfSavedLink: true });
    world.session.answerLeave('discard');
    await nextTask();
    await nextTask();
    expect(leaveQuestionOf(world)).not.toBeNull();
    expect(world.onLeave).not.toHaveBeenCalled();
    world.adapter.failWrite = null;
    world.adapter.writes.length = 0;
    world.session.answerLeave('save');
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(relativePaths(world, world.adapter.writes)).toContain('S');
    expect(await direction(world)).toEqual({ from: 'billing', dir: 'backward', agree: true });
  });

  it('mirror: saved reversal, undo, contracts written back, the schema fails → leave asks with the flag; Save → leaves, agreed', async () => {
    const world = await createWorld();

    reverse(world);
    await world.open().persistence.save();
    expect(await direction(world)).toEqual({ from: 'billing', dir: 'backward', agree: true });
    world.open().store.getState().undo();
    failSchema(world);
    await world.open().persistence.save();
    expect(await direction(world)).toEqual({ from: 'billing', dir: 'forward', agree: false });
    world.session.leave();
    await until(() => expect(leaveQuestionOf(world)).not.toBeNull());
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    world.session.answerLeave('discard');
    await nextTask();
    await nextTask();
    expect(leaveQuestionOf(world)).not.toBeNull();
    expect(world.onLeave).not.toHaveBeenCalled();
    world.adapter.failWrite = null;
    world.session.answerLeave('save');
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('select another schema with the flag: discard ignored, the schema stays; Save → switches, agreed', async () => {
    const world = await createWorld({ hasOtherSchema: true });

    await makeHalf(world);
    world.session.select(world.otherId!);
    await until(() => expect(leaveQuestionOf(world)).not.toBeNull());
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null, hasHalfSavedLink: true });
    world.session.answerLeave('discard');
    await nextTask();
    await nextTask();
    expect(world.open().schemaId).toBe(world.id);
    world.adapter.failWrite = null;
    world.session.answerLeave('save');
    await until(() => expect(world.open().schemaId).toBe(world.otherId));
    expect(await direction(world)).toEqual({ from: 'billing', dir: 'backward', agree: true });
  });

  it('control: a plain edit with the schema write failing (no linked step) → the usual question, discard leaves', async () => {
    const world = await createWorld();

    world.open().store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
    failSchema(world);
    await world.open().persistence.save();
    expect(half(world)).toBe(false);
    world.session.leave();
    await until(() => expect(leaveQuestionOf(world)).not.toBeNull());
    expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
    world.session.answerLeave('discard');
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
  });
});

describe('the close guard over the real unsaved work', () => {
  it('usual question (nothing on disk yet) → Save writes contracts, schema fails → asked again WITH the flag; discard ignored', async () => {
    const world = await createWorld();

    reverse(world);
    failSchema(world);
    const guard = createCloseGuard({
      getWork: () => world.session.unsavedWork,
      isAutosaveOn: () => false,
    });
    const event = { preventDefault: vi.fn() };
    const done = guard.onCloseRequest(event);

    await until(() => expect(guard.getState().open).toBe(true));
    // Nothing written yet: the halves agree, the usual three answers are right here
    expect(guard.getState()).toEqual({ open: true, isBusy: false, error: null });
    guard.answer('save');
    // The re-ask is the one with the error of the failed save (the first question had none)
    await until(() => expect(guard.getState().error).not.toBeNull());
    expect(guard.getState()).toMatchObject({ open: true, isBusy: false });
    expect(guard.getState().hasHalfSavedLink).toBe(true);
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'backward', agree: false });
    guard.answer('discard');
    await nextTask();
    expect(guard.getState().open).toBe(true);
    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalled();
  });
});

describe('symmetric half flag on the real disk', () => {
  it('saved reversal, undo, Save: contracts written back, schema fails → flag set; the next Save writes it, agreed; reopen agrees', async () => {
    const world = await createWorld();

    reverse(world);
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: false,
      isDirty: false,
      disk: { from: 'billing', dir: 'backward', agree: true },
    });
    world.adapter.writes.length = 0;
    world.open().store.getState().undo();
    world.adapter.failWrite = (path) => path === world.schemaAbsolutePath;
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: true,
      hasUnsavedSchema: true,
      writes: ['C', 'project.json', 'FAIL S'],
      disk: { from: 'billing', dir: 'forward', agree: false },
    });
    world.adapter.failWrite = null;
    world.adapter.writes.length = 0;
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
    const reopened = unwrap(await openProject(world.adapter, world.dir));

    expect(reopened.manifest.schemas.length).toBe(1);
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('(no false flag): reverse → Save → undo → Save, both good: flag false at every checkpoint, disk agrees each time', async () => {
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

describe('on the real disk through the session', () => {
  it('failed stamp → undo → Save: writes [contracts, project.json], schema untouched, clean, saved; a second Save writes nothing', async () => {
    const world = await createWorld();
    const schemaBefore = await fs.readFile(world.schemaAbsolutePath, 'utf8');

    await reverseAndFailStamp(world);
    world.open().store.getState().undo();
    // The undo makes the contracts dirty (the disk holds the reversed ones): the flag that the user sees before Save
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
    expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(schemaBefore);
    world.adapter.writes.length = 0;
    const contractsBefore = await fs.readFile(world.contractsAbsolutePath, 'utf8');

    await world.open().persistence.save();
    expect(relativePaths(world, world.adapter.writes).filter((entry) => entry === 'C')).toEqual([]);
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(contractsBefore);
    expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(schemaBefore);
  });

  it('failed stamp → undo → Save, stamp fails again → pair agrees, half off, contracts still dirty; next Save records it', async () => {
    const world = await createWorld();
    const schemaBefore = await fs.readFile(world.schemaAbsolutePath, 'utf8');

    await reverseAndFailStamp(world);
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
    world.adapter.afterWrite = null;
    world.adapter.failWrite = null;
    world.adapter.writes.length = 0;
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
    expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(schemaBefore);
  });

  it('failed stamp → undo → redo → Save: contracts first, then the schema; reversed pair agrees; clean', async () => {
    const world = await createWorld();

    await reverseAndFailStamp(world);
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

  it('(negative): the contracts FILE write fails (nothing on disk) → undo leaves everything clean, no flag, disk untouched', async () => {
    const world = await createWorld();
    const schemaBefore = await fs.readFile(world.schemaAbsolutePath, 'utf8');
    const contractsBefore = await fs.readFile(world.contractsAbsolutePath, 'utf8');

    reverse(world);
    let hasFailed = false;

    world.adapter.failWrite = (path) => {
      if (path === world.contractsAbsolutePath && !hasFailed) {
        hasFailed = true;

        return hasFailed;
      }

      return false;
    };

    await world.open().persistence.save();
    expect(relativePaths(world, world.adapter.writes)).toEqual(['FAIL C']);
    expect(flags(world).hasHalfSavedLink).toBe(false);
    world.adapter.failWrite = null;
    world.open().store.getState().undo();
    expect({ ...flags(world), isDirty: world.open().store.getState().isDirty }).toEqual({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
    });
    expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(schemaBefore);
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(contractsBefore);
  });

  it('failed stamp → undo → the autosave by itself writes the contracts back; schema untouched; clean', async () => {
    const world = await createWorld({ autosave: true });
    const schemaBefore = await fs.readFile(world.schemaAbsolutePath, 'utf8');

    reverse(world);
    failStampOnce(world);
    // The undo comes the moment the half flag appears (`F1` recorded), before any retry can run
    let isUndone = false;
    const unsub = world.open().store.subscribe((state) => {
      if (state.hasHalfSavedLink && !isUndone) {
        isUndone = true;
        world.adapter.failWrite = null;
        world.adapter.afterWrite = null;
        state.undo();
      }
    });

    await vi.waitFor(() => expect(isUndone).toBe(true), {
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

    expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(schemaBefore);
  });

  it('undo DURING a good contracts write → after a second Save the pair agrees', async () => {
    const world = await createWorld();

    reverse(world);

    world.adapter.afterWrite = (path) => {
      if (path === world.contractsAbsolutePath) {
        world.adapter.afterWrite = null;
        world.open().store.getState().undo();
      }
    };

    await world.open().persistence.save();
    world.adapter.writes.length = 0;
    await world.open().persistence.save();
    expect((await snap(world)).disk.agree).toBe(true);
  });

  it('failed stamp → undo → redo → undo → Save with the contracts file failing → Save → clean, saved, agreed', async () => {
    const world = await createWorld();

    await reverseAndFailStamp(world);
    const stateOf = () => world.open().store.getState();

    stateOf().undo();
    stateOf().redo();
    stateOf().undo();
    let hasFailed = false;

    world.adapter.failWrite = (path) => {
      if (path === world.contractsAbsolutePath && !hasFailed) {
        hasFailed = true;

        return hasFailed;
      }

      return false;
    };

    await world.open().persistence.save();
    world.adapter.failWrite = null;
    world.adapter.writes.length = 0;
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: false,
      isDirty: false,
      status: 'saved',
      disk: { agree: true },
    });
  });

  it('failed stamp → a plain contracts edit → undo it → undo the reversal → Save → clean, forward pair', async () => {
    const world = await createWorld();

    await reverseAndFailStamp(world);
    const stateOf = () => world.open().store.getState();

    expect(
      stateOf().dispatch({
        type: 'setContractValue',
        edgeId: 'in',
        contractId: 'b',
        path: ['title'],
        value: 'T1',
      } as never),
    ).toMatchObject({ ok: true });
    stateOf().undo();
    stateOf().undo();
    await world.open().persistence.save();
    expect(await snap(world)).toMatchObject({
      hasHalfSavedLink: false,
      isDirty: false,
      status: 'saved',
      disk: { from: 'orders', dir: 'forward', agree: true },
    });
  });
});
