// SSD-733 C: the holes Д1–Д3 of the reversal (architecture.md С-23, С-24) on the REAL disk, then "Don't save":
// both parts on disk are the old ones (bytes) and the pair agrees (the direction does not diverge).
import { promises as fs } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  bytes,
  direction,
  flags,
  leaveQ,
  rel,
  reverse,
  until,
  createWorld,
  type World,
} from './support';

/** A plain schema step: a node moves (no linked step). */
function move(world: World) {
  expect(
    world
      .open()
      .store.getState()
      .dispatch({ type: 'moveNodes', moves: [{ id: 'order', x: 5, y: 5 }] }),
  ).toEqual({ ok: true });
}

/** Leave with the usual question (no half on disk) and answer "Don't save": the session leaves. */
async function discard(world: World) {
  world.session.leave();
  await until(() => expect(leaveQ(world)).not.toBeNull());
  // no half of the step is on disk, so "Don't save" is offered (no flag in the question)
  expect(leaveQ(world)?.hasHalfSavedLink ?? false).toBe(false);
  world.session.answerLeave('discard');
  await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
}

describe('C: Д1–Д3 + "Don\'t save" -> both parts on disk are the old ones', () => {
  it('Д1: the C write fails -> S is not written, lastError, unsaved; "Don\'t save" leaves the old S and C (bytes)', async () => {
    const world = await createWorld();
    const b0 = await bytes(world);

    reverse(world);
    world.a.failWrite = (path) => path === world.cAbs;
    await world.open().persistence.save();
    expect(rel(world, world.a.writes)).toEqual(['FAIL C']);
    expect(world.open().persistence.lastError).not.toBeNull();
    expect({
      dirty: world.open().store.getState().isDirty,
      half: flags(world).hasHalfSavedLink,
    }).toEqual({
      dirty: true,
      half: false,
    });
    await discard(world);
    expect(await bytes(world)).toEqual(b0);
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('Д1 (autosave on): the quiet write on leave fails on C -> the question (no flag), "Don\'t save" leaves the old pair', async () => {
    const world = await createWorld({ autosave: true, enter: true });
    const b0 = await bytes(world);

    world.a.failWrite = (path) => path === world.cAbs;
    reverse(world);
    world.session.leave();
    await until(() => expect(leaveQ(world)).not.toBeNull());
    expect(leaveQ(world)?.error).not.toBeNull();
    expect(leaveQ(world)?.hasHalfSavedLink ?? false).toBe(false);
    expect(rel(world, world.a.writes).filter((x) => x === 'S')).toEqual([]);
    world.session.answerLeave('discard');
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await bytes(world)).toEqual(b0);
  });

  for (const damage of ['corrupt', 'io'] as const) {
    it(`Д2 (${damage} project.json): neither S nor C of the linked step reaches the disk; "Don't save" leaves both old`, async () => {
      const world = await createWorld();
      const b0 = await bytes(world);

      reverse(world);

      if (damage === 'corrupt') {
        await fs.writeFile(world.mAbs, '{ not json', 'utf8');
      } else {
        world.a.failRead = (path) => path === world.mAbs;
      }

      await world.open().persistence.save();
      expect(world.open().persistence.lastError).not.toBeNull();
      expect(rel(world, world.a.writes).filter((x) => x === 'S' || x === 'C')).toEqual([]);
      expect(await bytes(world)).toEqual(b0);
      world.a.failRead = null;
      await discard(world);
      expect(await bytes(world)).toEqual(b0);
      expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
    });
  }

  it('Д2 control: the same corrupt project.json with a plain schema edit -> the schema file IS written (hybrid SSD-710)', async () => {
    const world = await createWorld();
    const b0 = await bytes(world);

    move(world);
    await fs.writeFile(world.mAbs, '{ not json', 'utf8');
    await world.open().persistence.save();
    expect(world.open().persistence.lastError).not.toBeNull();
    expect(rel(world, world.a.writes)).toEqual(['S']);
    expect((await bytes(world)).s).not.toBe(b0.s);
  });

  it('Д3: the reversal comes DURING the write of S of a plain edit -> that cycle writes no C; C of the next cycle fails; "Don\'t save" -> C old, S without the reversal', async () => {
    const world = await createWorld();
    const c0 = (await bytes(world)).c;

    move(world);
    let reversed = false;

    world.a.afterWrite = (path) => {
      if (path === world.sAbs && !reversed) {
        reversed = true;
        reverse(world);
        // the next cycle (C first) fails on C: what this cycle left on disk stays observable
        world.a.failWrite = (failedPath) => failedPath === world.cAbs;
      }
    };

    await world.open().persistence.save();
    world.a.afterWrite = null;
    expect(reversed).toBe(true);
    expect(rel(world, world.a.writes)).toEqual(['S', 'project.json', 'FAIL C']);
    expect(world.open().store.getState().isDirty).toBe(true);
    const s1 = (await bytes(world)).s;

    expect((await direction(world)).from).toBe('orders');
    expect(await fs.readFile(world.cAbs, 'utf8')).toBe(c0);
    world.a.failWrite = null;
    await discard(world);
    expect(await bytes(world)).toEqual({ s: s1, c: c0 });
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('Д3 continued: without failures the same Save goes on with a new cycle — C, then S — reversed and agreed', async () => {
    const world = await createWorld();

    move(world);
    let reversed = false;

    world.a.afterWrite = (path) => {
      if (path === world.sAbs && !reversed) {
        reversed = true;
        reverse(world);
      }
    };

    await world.open().persistence.save();
    world.a.afterWrite = null;
    expect(rel(world, world.a.writes)).toEqual([
      'S',
      'project.json',
      'C',
      'project.json',
      'S',
      'project.json',
    ]);
    expect(await direction(world)).toEqual({ from: 'billing', dir: 'backward', agree: true });
    expect(world.open().store.getState().isDirty).toBe(false);
  });
});
