// SSD-924 (tester), through the session: what is refused while another schema is on its way (S-17), a regression till
// SSD-949, and how long the sign "on its way" stands when the way goes through a question. The mouse and the keys:
// tests/e2e/save/switch-begun.spec.ts.
import { describe, expect, it } from 'vitest';
import { A, arrive, calm, world } from '../held/support';

describe('S-17: refused while the chosen schema is being read, and never done later', () => {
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
    if (what === 'remove') expect((await w.session.remove(w.b.id)).ok).toBe(false);
    if (what === 'select') w.session.select(w.b.id);
    if (what === 'leave') w.session.leave();
    gate.release();
    await calm();
    expect(w.open()).toBe('Y');
    expect(await w.onDisk()).toEqual(names);
    expect(w.onLeave).not.toHaveBeenCalled();
    expect(w.now().busy).toBe(false);
  });
});
