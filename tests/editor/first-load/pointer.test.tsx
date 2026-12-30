// SSD-868 (tester), S-8: the mouse button is still down when a rename started by that press has been written. The screen
// must not be rebuilt under it, or the click on the row is lost (SSD-382).
import { expect, it } from 'vitest';
import { CONTRACTS_PATH_X, CONTRACTS_PATH_Y, calm, expectOneWait, readingX } from './support';

function press(type: 'pointerdown' | 'pointerup') {
  return document.dispatchEvent(new Event(type, { bubbles: true }));
}

it('S-8 X has been read and the rename written, the button is still down', async () => {
  const world = await readingX();

  press('pointerdown');
  // the press takes the focus from the name field, and its write starts in the same task
  const renaming = world.session.rename(CONTRACTS_PATH_X.id, 'New');

  await calm();
  expect((await world.files.manifest()).schemas[0]!.name).toBe('New');
  await world.xEnds();
  expect(world.openings).toEqual([]);
  expect(world.now()).toEqual({ open: null, loading: true, notice: null });

  press('pointerup');
  world.session.select(CONTRACTS_PATH_Y.id);
  expect(await renaming).toEqual({ ok: true });
  await calm();

  expect(world.openings).toEqual([CONTRACTS_PATH_Y.id]);
  expect(world.now()).toEqual({ open: CONTRACTS_PATH_Y.id, loading: false, notice: null });
  expectOneWait(world.states);
});
