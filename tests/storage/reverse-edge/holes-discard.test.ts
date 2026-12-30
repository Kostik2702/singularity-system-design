// The holes of the reversal on the real disk, then "Don't save": both parts on disk are the old ones, byte for byte,
// and the pair agrees on the direction.
import { promises as fs } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  bytes,
  direction,
  flags,
  leaveQuestionOf,
  relativePaths,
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
  await until(() => expect(leaveQuestionOf(world)).not.toBeNull());
  // no half of the step is on disk, so "Don't save" is offered (no flag in the question)
  expect(leaveQuestionOf(world)?.hasHalfSavedLink ?? false).toBe(false);
  world.session.answerLeave('discard');
  await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
}

describe('C: Д1–Д3 + "Don\'t save" -> both parts on disk are the old ones', () => {
  it('Д1: the C write fails -> S is not written, lastError, unsaved; "Don\'t save" leaves the old S and C (bytes)', async () => {
    const world = await createWorld();
    const bytesBefore = await bytes(world);

    reverse(world);
    world.adapter.failWrite = (path) => path === world.contractsAbsolutePath;
    await world.open().persistence.save();
    expect(relativePaths(world, world.adapter.writes)).toEqual(['FAIL C']);
    expect(world.open().persistence.lastError).not.toBeNull();
    expect({
      dirty: world.open().store.getState().isDirty,
      half: flags(world).hasHalfSavedLink,
    }).toEqual({
      dirty: true,
      half: false,
    });
    await discard(world);
    expect(await bytes(world)).toEqual(bytesBefore);
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('Д1 (autosave on): the quiet write on leave fails on C -> the question (no flag), "Don\'t save" leaves the old pair', async () => {
    const world = await createWorld({ autosave: true, isEntered: true });
    const bytesBefore = await bytes(world);

    world.adapter.failWrite = (path) => path === world.contractsAbsolutePath;
    reverse(world);
    world.session.leave();
    await until(() => expect(leaveQuestionOf(world)).not.toBeNull());
    expect(leaveQuestionOf(world)?.error).not.toBeNull();
    expect(leaveQuestionOf(world)?.hasHalfSavedLink ?? false).toBe(false);
    expect(relativePaths(world, world.adapter.writes).filter((entry) => entry === 'S')).toEqual([]);
    world.session.answerLeave('discard');
    await until(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await bytes(world)).toEqual(bytesBefore);
  });

  for (const damage of ['corrupt', 'io'] as const) {
    it(`Д2 (${damage} project.json): neither S nor C of the linked step reaches the disk; "Don't save" leaves both old`, async () => {
      const world = await createWorld();
      const bytesBefore = await bytes(world);

      reverse(world);

      if (damage === 'corrupt') {
        await fs.writeFile(world.manifestAbsolutePath, '{ not json', 'utf8');
      } else {
        world.adapter.failRead = (path) => path === world.manifestAbsolutePath;
      }

      await world.open().persistence.save();
      expect(world.open().persistence.lastError).not.toBeNull();
      expect(
        relativePaths(world, world.adapter.writes).filter(
          (entry) => entry === 'S' || entry === 'C',
        ),
      ).toEqual([]);
      expect(await bytes(world)).toEqual(bytesBefore);
      world.adapter.failRead = null;
      await discard(world);
      expect(await bytes(world)).toEqual(bytesBefore);
      expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
    });
  }

  it('Д2 control: the same corrupt project.json with a plain schema edit -> the schema file IS written (hybrid SSD-710)', async () => {
    const world = await createWorld();
    const bytesBefore = await bytes(world);

    move(world);
    await fs.writeFile(world.manifestAbsolutePath, '{ not json', 'utf8');
    await world.open().persistence.save();
    expect(world.open().persistence.lastError).not.toBeNull();
    expect(relativePaths(world, world.adapter.writes)).toEqual(['S']);
    expect((await bytes(world)).schemaText).not.toBe(bytesBefore.schemaText);
  });

  it('Д3: the reversal comes DURING the write of S of a plain edit -> that cycle writes no C; C of the next cycle fails; "Don\'t save" -> C old, S without the reversal', async () => {
    const world = await createWorld();
    const contractsBefore = (await bytes(world)).contracts;

    move(world);
    let isReversed = false;

    world.adapter.afterWrite = (path) => {
      if (path === world.schemaAbsolutePath && !isReversed) {
        isReversed = true;
        reverse(world);
        // the next cycle (C first) fails on C: what this cycle left on disk stays observable
        world.adapter.failWrite = (failedPath) => failedPath === world.contractsAbsolutePath;
      }
    };

    await world.open().persistence.save();
    world.adapter.afterWrite = null;
    expect(isReversed).toBe(true);
    expect(relativePaths(world, world.adapter.writes)).toEqual(['S', 'project.json', 'FAIL C']);
    expect(world.open().store.getState().isDirty).toBe(true);
    const schemaTextBefore = (await bytes(world)).schemaText;

    expect((await direction(world)).from).toBe('orders');
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(contractsBefore);
    world.adapter.failWrite = null;
    await discard(world);
    expect(await bytes(world)).toEqual({
      schemaText: schemaTextBefore,
      contracts: contractsBefore,
    });
    expect(await direction(world)).toEqual({ from: 'orders', dir: 'forward', agree: true });
  });

  it('Д3 continued: without failures the same Save goes on with a new cycle — C, then S — reversed and agreed', async () => {
    const world = await createWorld();

    move(world);
    let isReversed = false;

    world.adapter.afterWrite = (path) => {
      if (path === world.schemaAbsolutePath && !isReversed) {
        isReversed = true;
        reverse(world);
      }
    };

    await world.open().persistence.save();
    world.adapter.afterWrite = null;
    expect(relativePaths(world, world.adapter.writes)).toEqual([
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
