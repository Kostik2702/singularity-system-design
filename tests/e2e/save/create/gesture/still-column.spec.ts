/// <reference lib="dom" />
// The left column does not move under a double click, a long name or without a gesture.
import { expect, test } from '@playwright/test';
import { edges } from '@tests/e2e/editor/support';
import { diagramNameField } from '@tests/e2e/shared/locators';
import { schemaItem } from '@tests/e2e/save/support';
import {
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  getPaletteItem,
  column,
  pause,
  centre,
  openName,
  typesOn,
  disk,
  typesIn,
  start,
  plus,
  drop,
  link,
  ended,
  under,
} from '@tests/e2e/save/gesture-support';

test.use({ locale: 'en-US' });

test('a double click on a type below a long list', async ({ page }) => {
  await start(page, { total: 28 });
  await plus(page, 'Diagram 29');
  await getPaletteItem(page, 'queue').scrollIntoViewIfNeeded();
  const scroll = () => column(page).evaluate((element) => element.scrollTop);
  const was = await scroll();

  expect(was).toBeGreaterThan(100);
  const point = await centre(page, getPaletteItem(page, 'queue'));

  await page.mouse.click(point.x, point.y);
  await pause(page, 80);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => openName(page)).toBe('Diagram 29');
  await expect.poll(() => typesOn(page)).toEqual(['queue', 'queue']);
  expect(Math.abs((await scroll()) - was)).toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(
      (at) =>
        document
          .elementFromPoint(at.x, at.y)
          ?.closest('[data-node-type]')
          ?.getAttribute('data-node-type'),
      point,
    ),
  ).toBe('queue');
});

test('a long name scrolled the field itself: the column scroll is unchanged, no other schema opens', async ({
  page,
}) => {
  await start(page, { total: 28 });
  await plus(page, 'Diagram 29');
  await diagramNameField(page).pressSequentially(
    'A very long name of a diagram that does not fit into the field',
  );
  const name = await diagramNameField(page).inputValue();

  await getPaletteItem(page, 'queue').scrollIntoViewIfNeeded();
  const scroll = () => column(page).evaluate((element) => element.scrollTop);
  const was = await scroll();

  expect(was).toBeGreaterThan(100);
  const point = await centre(page, getPaletteItem(page, 'queue'));

  await page.mouse.click(point.x, point.y);
  await pause(page, 80);
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => (await disk(page)).names.at(-1)).toBe(name);
  await pause(page, 500);
  expect(await openName(page)).toBe(name);
  expect(await typesOn(page)).toEqual(['queue', 'queue']);
  expect(Math.abs((await scroll()) - was)).toBeLessThanOrEqual(1);
});

test.describe('without a gesture the column does not move', () => {
  for (const what of ['rename', 'creation'] as const) {
    test(`a schema picked from the scrolled list, then ${what} by Enter`, async ({ page }) => {
      await start(page, { total: 28 });
      const scroll = () => column(page).evaluate((element) => element.scrollTop);

      await column(page).evaluate((element) => {
        element.scrollTop = 300;
      });

      await expect.poll(scroll).toBe(300);
      await schemaItem(page, 'Flow 12').click();
      await expect.poll(() => openName(page)).toBe('Flow 12');

      await column(page).evaluate((element) => {
        element.scrollTop = 0;
      });

      if (what === 'creation') {
        await plus(page, 'Diagram 29');
      } else {
        await schemaItem(page, 'Flow 5').getByRole('button', { name: 'Rename' }).click();
        await diagramNameField(page).fill('Bills');
      }

      const was = what === 'creation' ? null : await scroll();

      await page.keyboard.press('Enter');
      await expect(diagramNameField(page)).toHaveCount(0);
      await pause(page, 300);

      if (was === null) {
        expect(await openName(page)).toBe('Diagram 29');
      } else {
        expect(await scroll()).toBe(was);
      }
    });
  }
});

test.describe('without a started gesture everything is as before', () => {
  test('"+" and Esc, then a click on a type: the node is in X', async ({ page }) => {
    await start(page);
    await plus(page);
    await page.keyboard.press('Escape');
    await getPaletteItem(page, 'queue').click();
    await ended(page, DIAGRAM_ONE, [DIAGRAM_ONE, DIAGRAM_TWO]);
    await expect.poll(() => typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database', 'queue']);
  });

  test('a type dragged onto the sheet without "+": one node exactly under the pointer', async ({
    page,
  }) => {
    await start(page);
    const at = await drop(page, 'queue');

    await ended(page, DIAGRAM_ONE, [DIAGRAM_ONE, DIAGRAM_TWO]);
    await expect.poll(() => typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database', 'queue']);
    expect(await typesOn(page)).toEqual(['client', 'database', 'queue']);
    await under(page, 'queue', at);
  });

  test('an edge drawn without "+": one edge in X', async ({ page }) => {
    await start(page);
    await link(page, 'handle');
    await expect(edges(page)).toHaveCount(1);
    await expect.poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.edges).toHaveLength(1);
    expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
  });
});
