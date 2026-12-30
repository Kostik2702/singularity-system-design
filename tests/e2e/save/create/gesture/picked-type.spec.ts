/// <reference lib="dom" />
// A type picked by keyboard or by a press that is not a click, and a drag or an edge that fails.
import { expect, test, type Page } from '@playwright/test';
import { edges } from '@tests/e2e/editor/support';
import { expectState, schemaItem, setDelay, status, byTestId } from '@tests/e2e/save/support';
import {
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
  SLOW,
  SPEEDS,
  getPaletteItem,
  pause,
  centre,
  emptySpot,
  typesOn,
  disk,
  typesIn,
  start,
  plus,
  shiftAlpha,
  placeOf,
  carry,
  link,
  ended,
  nodesOfSheet,
  usable,
} from '@tests/e2e/save/gesture-support';

test.use({ locale: 'en-US' });

test('a type is picked while the previous schema is still being written before creation', async ({
  page,
}) => {
  await start(page);
  const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

  await shiftAlpha(page);
  await setDelay(page, SLOW);
  await plus(page);
  await page.keyboard.press('Enter');
  const point = await centre(page, getPaletteItem(page, 'queue'));

  await page.mouse.click(point.x, point.y);
  expect(await placeOf(page, DIAGRAM_ONE, 'n_a'), 'X is not written yet').toEqual(was);
  await ended(page, DIAGRAM_THREE);
  await nodesOfSheet(page, ['queue']);
  expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
});

test('a type picked by keyboard, slow: focus stays on the item, a second Enter adds a second node', async ({
  page,
}) => {
  await start(page);
  await setDelay(page, SLOW);
  await plus(page);
  await page.keyboard.press('Tab');
  await expect(getPaletteItem(page, 'client')).toBeFocused();
  await page.keyboard.press('Enter');
  await ended(page, DIAGRAM_THREE);
  await expect.poll(() => typesOn(page)).toEqual(['client']);
  await expect(getPaletteItem(page, 'client')).toBeFocused();
  await pause(page, 1000);
  await page.keyboard.press('Enter');
  await nodesOfSheet(page, ['client', 'client']);
});

test('Tab and Enter at once with a fast storage', async ({ page }) => {
  await start(page);
  await plus(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await ended(page, DIAGRAM_THREE);
  await nodesOfSheet(page, ['client']);
  await expect(getPaletteItem(page, 'client')).toBeFocused();
});

test.describe('a press on a type that is not a click', () => {
  for (const how of ['right button', 'held still for 1.5 s'] as const) {
    test(how, async ({ page }) => {
      await start(page);
      await plus(page);
      const point = await centre(page, getPaletteItem(page, 'queue'));

      if (how === 'right button') {
        await page.mouse.click(point.x, point.y, { button: 'right' });
      } else {
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await pause(page, 1500);
        await page.mouse.up();
      }

      await ended(page, DIAGRAM_THREE);
      await pause(page, 400);
      // A type held still lands in Z: the item under the hand is not rebuilt
      const held = how === 'right button' ? [] : ['queue'];

      expect(await typesOn(page)).toEqual(held);
      await usable(page);
      await getPaletteItem(page, 'queue').click();
      await nodesOfSheet(page, [...held, 'queue']);
    });
  }
});

test.describe('a drag that ends off the sheet', () => {
  const ENDS: Record<string, (page: Page) => Promise<void>> = {
    'Esc over the sheet': async (page) => {
      await page.keyboard.press('Escape');
      await page.mouse.up();
    },
    'over the schema list': async (page) => {
      const point = await centre(page, schemaItem(page, DIAGRAM_TWO));

      await page.mouse.move(point.x, point.y, { steps: 5 });
      await page.mouse.up();
    },
    'over the header': async (page) => {
      const point = await centre(page, status(page));

      await page.mouse.move(point.x, point.y, { steps: 5 });
      await page.mouse.up();
    },
    'over the right column': async (page) => {
      const point = await centre(page, byTestId(page, 'inspector'));

      await page.mouse.move(point.x, point.y, { steps: 5 });
      await page.mouse.up();
    },
  };

  for (const [name, end] of Object.entries(ENDS)) {
    test(name, async ({ page }) => {
      await start(page);
      await plus(page);
      await carry(page, 'queue', { to: await emptySpot(page) });
      await end(page);
      await ended(page, DIAGRAM_THREE);
      await pause(page, 400);
      expect(await typesOn(page)).toEqual([]);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
      expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
      await usable(page);
      await plus(page, 'Diagram 4');
      await page.keyboard.press('Enter');
      await ended(page, 'Diagram 4', [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE, 'Diagram 4']);
      await pause(page, 300);
      expect(await typesOn(page)).toEqual([]);
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`an edge started right after "+" stays in the previous schema, ${speed}`, () => {
    for (const [name, to, stop] of [
      ['the Beta handle', 'handle', 0],
      ['the body of the Beta node', 'body', 0],
      ['the Beta handle, a 1,5 s pause midway', 'handle', 1500],
    ] as const) {
      test(name, async ({ page }) => {
        await start(page);
        await setDelay(page, delay);
        await plus(page);
        await link(page, to, stop);
        await ended(page, DIAGRAM_ONE);
        await expect(edges(page)).toHaveCount(1);
        await expect
          .poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.edges)
          .toHaveLength(1);
        const { sheets } = await disk(page);

        expect(sheets[DIAGRAM_ONE]!.edges[0]).toMatchObject({
          from: { node: 'n_a' },
          to: { node: 'n_b' },
        });
        expect([sheets[DIAGRAM_THREE]!.nodes, sheets[DIAGRAM_THREE]!.edges]).toEqual([[], []]);
        await setDelay(page, 0);
        await usable(page);
      });
    }
  });
}

test.describe('an edge that fails', () => {
  test('an empty spot of the sheet', async ({ page }) => {
    await start(page);
    await plus(page);
    await link(page, 'empty');
    await ended(page, DIAGRAM_THREE);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await typesOn(page)).toEqual([]);
    expect((await disk(page)).sheets[DIAGRAM_ONE]!.edges).toHaveLength(0);
  });

  test('the edge already exists: the duplicate message is shown', async ({ page }) => {
    await start(page);
    await link(page, 'handle');
    await expect(edges(page)).toHaveCount(1);
    await expectState(page, 'saved');
    const textX = (await disk(page)).texts[DIAGRAM_ONE];

    await plus(page);
    await link(page, 'handle');
    await ended(page, DIAGRAM_THREE);
    await expect(page.getByText(/already/i).first()).toBeVisible();
    expect(await typesOn(page)).toEqual([]);
    expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(textX);
  });
});
