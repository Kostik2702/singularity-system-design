// SSD-924 (tester), through the session: what is confirmed or chosen while another schema is on its way (S-17) waits for
// it since SSD-949, and how long the sign "on its way" stands when the way goes through a question. The mouse and the keys:
// tests/e2e/save/switch-begun.spec.ts.
import { describe, expect, it } from 'vitest';
import { A, arrive, calm, createWorld } from '@tests/editor/held/support';

describe('S-17: asked while the chosen schema is being read, done after it (SSD-949)', () => {
  it.each([
    ['the deletion of another one', 'remove'],
    ['the choice of a third one', 'select'],
    ['the way to the projects', 'leave'],
  ] as const)('%s', async (_name, what) => {
    const world = await createWorld();
    const gate = world.stop('readText', A.file);

    world.session.select(A.id);
    await arrive(gate, 'the read of A');
    const names = await world.onDisk();
    const removed = what === 'remove' ? world.session.remove(world.entryB.id) : null;

    if (what === 'select') {
      world.session.select(world.entryB.id);
    }

    if (what === 'leave') {
      world.session.leave();
    }

    await calm();
    expect(await world.onDisk(), 'nothing is done ahead').toEqual(names);
    expect(world.onLeave).not.toHaveBeenCalled();
    gate.release();
    await calm();
    expect(world.open()).toBe(what === 'select' ? 'Beta' : 'Y');
    expect((await removed)?.ok ?? true).toBe(true);
    expect(await world.onDisk()).toEqual(what === 'remove' ? ['X', 'Y'] : names);
    expect(world.onLeave).toHaveBeenCalledTimes(what === 'leave' ? 1 : 0);
    expect(world.now().isBusy).toBe(false);
  });
});
