// SSD-733 C: the holes Д1–Д3 of the reversal (architecture.md С-23, С-24) on the REAL disk, then "Don't save":
// both parts on disk are the old ones (bytes) and the pair agrees (the direction does not diverge).
import { promises as fs } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bytes, direction, flags, leaveQ, rel, reverse, until, world, type World } from './support';

/** A plain schema step: a node moves (no linked step). */
const move = (w: World) =>
  expect(
    w
      .open()
      .store.getState()
      .dispatch({ type: 'moveNodes', moves: [{ id: 'order', x: 5, y: 5 }] }),
  ).toEqual({ ok: true });

/** Leave with the usual question (no half on disk) and answer "Don't save": the session leaves. */
async function discard(w: World) {
  w.session.leave();
  await until(() => expect(leaveQ(w)).not.toBeNull());
  // no half of the step is on disk, so "Don't save" is offered (no flag in the question)
  expect(leaveQ(w)?.hasHalfSavedLink ?? false).toBe(false);
  w.session.answerLeave('discard');
  await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
}

describe('C: Д1–Д3 + "Don\'t save" -> both parts on disk are the old ones', () => {
  it('Д1: the C write fails -> S is not written, lastError, unsaved; "Don\'t save" leaves the old S and C (bytes)', async () => {
    const w = await world();
    const b0 = await bytes(w);

    reverse(w);
    w.a.failWrite = (p) => p === w.cAbs;
    await w.open().persistence.save();
    expect(rel(w, w.a.writes)).toEqual(['FAIL C']);
    expect(w.open().persistence.lastError).not.toBeNull();
    expect({ dirty: w.open().store.getState().isDirty, half: flags(w).hasHalfSavedLink }).toEqual({
      dirty: true,
      half: false,
    });
    await discard(w);
    expect(await bytes(w)).toEqual(b0);
    expect(await direction(w)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('Д1 (autosave on): the quiet write on leave fails on C -> the question (no flag), "Don\'t save" leaves the old pair', async () => {
    const w = await world({ autosave: true, enter: true });
    const b0 = await bytes(w);

    w.a.failWrite = (p) => p === w.cAbs;
    reverse(w);
    w.session.leave();
    await until(() => expect(leaveQ(w)).not.toBeNull());
    expect(leaveQ(w)?.error).not.toBeNull();
    expect(leaveQ(w)?.hasHalfSavedLink ?? false).toBe(false);
    expect(rel(w, w.a.writes).filter((x) => x === 'S')).toEqual([]);
    w.session.answerLeave('discard');
    await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(await bytes(w)).toEqual(b0);
  });

  for (const damage of ['corrupt', 'io'] as const) {
    it(`Д2 (${damage} project.json): neither S nor C of the linked step reaches the disk; "Don't save" leaves both old`, async () => {
      const w = await world();
      const b0 = await bytes(w);

      reverse(w);

      if (damage === 'corrupt') {
        await fs.writeFile(w.mAbs, '{ not json', 'utf8');
      } else {
        w.a.failRead = (p) => p === w.mAbs;
      }

      await w.open().persistence.save();
      expect(w.open().persistence.lastError).not.toBeNull();
      expect(rel(w, w.a.writes).filter((x) => x === 'S' || x === 'C')).toEqual([]);
      expect(await bytes(w)).toEqual(b0);
      w.a.failRead = null;
      await discard(w);
      expect(await bytes(w)).toEqual(b0);
      expect(await direction(w)).toEqual({ from: 'orders', dir: 'forward', agree: true });
    });
  }

  it('Д2 control: the same corrupt project.json with a plain schema edit -> the schema file IS written (hybrid SSD-710)', async () => {
    const w = await world();
    const b0 = await bytes(w);

    move(w);
    await fs.writeFile(w.mAbs, '{ not json', 'utf8');
    await w.open().persistence.save();
    expect(w.open().persistence.lastError).not.toBeNull();
    expect(rel(w, w.a.writes)).toEqual(['S']);
    expect((await bytes(w)).s).not.toBe(b0.s);
  });

  it('Д3: the reversal comes DURING the write of S of a plain edit -> that cycle writes no C; C of the next cycle fails; "Don\'t save" -> C old, S without the reversal', async () => {
    const w = await world();
    const c0 = (await bytes(w)).c;

    move(w);
    let reversed = false;

    w.a.afterWrite = (p) => {
      if (p === w.sAbs && !reversed) {
        reversed = true;
        reverse(w);
        // the next cycle (C first) fails on C: what this cycle left on disk stays observable
        w.a.failWrite = (q) => q === w.cAbs;
      }
    };

    await w.open().persistence.save();
    w.a.afterWrite = null;
    expect(reversed).toBe(true);
    expect(rel(w, w.a.writes)).toEqual(['S', 'project.json', 'FAIL C']);
    expect(w.open().store.getState().isDirty).toBe(true);
    const s1 = (await bytes(w)).s;

    expect((await direction(w)).from).toBe('orders');
    expect(await fs.readFile(w.cAbs, 'utf8')).toBe(c0);
    w.a.failWrite = null;
    await discard(w);
    expect(await bytes(w)).toEqual({ s: s1, c: c0 });
    expect(await direction(w)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('Д3 continued: without failures the same Save goes on with a new cycle — C, then S — reversed and agreed', async () => {
    const w = await world();

    move(w);
    let reversed = false;

    w.a.afterWrite = (p) => {
      if (p === w.sAbs && !reversed) {
        reversed = true;
        reverse(w);
      }
    };

    await w.open().persistence.save();
    w.a.afterWrite = null;
    expect(rel(w, w.a.writes)).toEqual([
      'S',
      'project.json',
      'C',
      'project.json',
      'S',
      'project.json',
    ]);
    expect(await direction(w)).toEqual({ from: 'billing', dir: 'backward', agree: true });
    expect(w.open().store.getState().isDirty).toBe(false);
  });
});
