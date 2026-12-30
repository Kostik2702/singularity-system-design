import { expect, test } from '@playwright/test';
import { COMPONENTS, THEMES, itemsOf, openGallery } from './support';

// П1 / К1: каждый из 12 компонентов найден в галерее по data-gallery-item в обеих темах.
for (const theme of THEMES) {
  test.describe(`галерея, тема ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await openGallery(page, theme);
    });

    for (const component of COMPONENTS) {
      test(`${component} есть в галерее и виден`, async ({ page }) => {
        const items = itemsOf(page, component);
        const count = await items.count();

        expect(count, `нет ни одного data-gallery-item для ${component}`).toBeGreaterThan(0);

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

    test('контроль поиска: несуществующий компонент не находится, Icon не захватывает IconButton', async ({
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

test('С1: все данные галереи принадлежат только известным компонентам', async ({ page }) => {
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

test('тема действительно применяется: фон тёмной темы темнее светлой', async ({ page }) => {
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

test('галерея прокручивается колесом: последний раздел достижим', async ({ page }) => {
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
