// SSD-924 (tester), through the session: what is confirmed or chosen while another schema is on its way (S-17) waits for
// it since SSD-949, and how long the sign "on its way" stands when the way goes through a question. The mouse and the keys:
// tests/e2e/save/switch-begun.spec.ts.
import { describe, expect, it } from 'vitest';
import { A, arrive, calm, world } from '@tests/editor/held/support';

describe('S-17: asked while the chosen schema is being read, done after it (SSD-949)', () => {
  it.each([
    ['the deletion of another one', 'remove'],
    ['the choice of a third one', 'select'],
    ['the way to the projects', 'leave'],
  ] as const)('%s', async (_name, what) => {
    const w = await world();
    const gate = w.stop('readText', A.file);

    w.session.select(A.id);
    await arrive(gate, 'the read of A');
    const names = await w.onDisk();
    const removed = what === 'remove' ? w.session.remove(w.b.id) : null;

    if (what === 'select') {
      w.session.select(w.b.id);
    }

    if (what === 'leave') {
      w.session.leave();
    }

    await calm();
    expect(await w.onDisk(), 'nothing is done ahead').toEqual(names);
    expect(w.onLeave).not.toHaveBeenCalled();
    gate.release();
    await calm();
    expect(w.open()).toBe(what === 'select' ? 'Beta' : 'Y');
    expect((await removed)?.ok ?? true).toBe(true);
    expect(await w.onDisk()).toEqual(what === 'remove' ? ['X', 'Y'] : names);
    expect(w.onLeave).toHaveBeenCalledTimes(what === 'leave' ? 1 : 0);
    expect(w.now().isBusy).toBe(false);
  });
});
