// SSD-868 (tester), S-8: the mouse button is still down when a rename started by that press has been written. The screen
// must not be rebuilt under it, or the click on the row is lost (SSD-382).
import { expect, it } from 'vitest';
import { X, Y, calm, expectOneWait, readingX } from './support';

const press = (type: 'pointerdown' | 'pointerup') =>
  document.dispatchEvent(new Event(type, { bubbles: true }));

it('S-8 X has been read and the rename written, the button is still down', async () => {
  const t = await readingX();

  press('pointerdown');
  // the press takes the focus from the name field, and its write starts in the same task
  const renaming = t.session.rename(X.id, 'New');

  await calm();
  expect((await t.files.manifest()).schemas[0]!.name).toBe('New');
  await t.xEnds();
  expect(t.openings).toEqual([]);
  expect(t.now()).toEqual({ open: null, loading: true, notice: null });

  press('pointerup');
  t.session.select(Y.id);
  expect(await renaming).toEqual({ ok: true });
  await calm();

  expect(t.openings).toEqual([Y.id]);
  expect(t.now()).toEqual({ open: Y.id, loading: false, notice: null });
  expectOneWait(t.states);
});
