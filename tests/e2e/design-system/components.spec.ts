import { expect, test } from '@playwright/test';
import { COMPONENTS, THEMES, itemsOf, openGallery } from './support';

for (const theme of THEMES) {
  test.describe(`gallery, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await openGallery(page, theme);
    });

    for (const component of COMPONENTS) {
      test(`${component} is in the gallery and visible`, async ({ page }) => {
        const items = itemsOf(page, component);
        const count = await items.count();

        expect(count, `there is no data-gallery-item for ${component}`).toBeGreaterThan(0);

        for (let i = 0; i < count; i++) {
          const one = items.nth(i);

          await one.scrollIntoViewIfNeeded();
          await expect(one).toBeVisible();
          const box = await one.boundingBox();

          expect(box?.width, (await one.getAttribute('data-gallery-item')) ?? '').toBeGreaterThan(
            0,
          );
          expect(box?.height).toBeGreaterThan(0);
        }
      });
    }

    test('search control: a missing component is not found, Icon does not capture IconButton', async ({
      page,
    }) => {
      expect(await itemsOf(page, 'NoSuchComponent').count()).toBe(0);
      const labels = await itemsOf(page, 'Icon').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-gallery-item') ?? ''),
      );

      expect(labels.length).toBeGreaterThan(0);

      for (const label of labels) {
        expect(label.startsWith('Icon / ')).toBe(true);
      }

      expect(await itemsOf(page, 'IconButton').count()).toBeGreaterThan(0);
    });
  });
}

test('all gallery data belongs to known components only', async ({ page }) => {
  await openGallery(page, 'dark');
  const titles = await page
    .locator('[data-gallery-item]')
    .evaluateAll((elements) =>
      elements.map(
        (element) => (element.getAttribute('data-gallery-item') ?? '').split(' / ')[0] ?? '',
      ),
    );

  expect(titles.length).toBeGreaterThan(0);
  expect([...new Set(titles)].sort()).toEqual([...COMPONENTS].sort());
});

test('the theme really applies: the dark background is darker than the light one', async ({
  page,
}) => {
  const luminance = async () =>
    page.locator('main').evaluate((node) => {
      const match = getComputedStyle(node).backgroundColor.match(/[\d.]+/g) ?? [];
      const [red = 0, green = 0, blue = 0] = match.map(Number);

      return (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
    });

  await openGallery(page, 'dark');
  const dark = await luminance();

  await openGallery(page, 'light');
  const light = await luminance();

  expect(dark).toBeLessThan(0.3);
  expect(light).toBeGreaterThan(0.7);
});

test('the gallery scrolls with the wheel: the last section is reachable', async ({ page }) => {
  await openGallery(page, 'dark');
  const last = itemsOf(page, 'Tooltip').last();

  await expect(last).toBeAttached();
  await page.mouse.move(400, 300);
  const before = await page.evaluate(() => window.scrollY);

  for (let i = 0; i < 80; i++) {
    await page.mouse.wheel(0, 600);
  }

  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 1000);
  await expect(last).toBeInViewport();
});
