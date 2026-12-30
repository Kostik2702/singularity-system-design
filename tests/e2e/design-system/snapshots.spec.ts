import { expect, test } from '@playwright/test';
import { COMPONENTS, THEMES, itemsOf, openGallery } from './support';

// Pixels are compared only on macOS: the references were taken on darwin and Linux draws fonts differently.
const PIXEL_SKIP_REASON =
  'сравнение пикселей с эталоном только на macOS (darwin): эталоны сняты на darwin, на других платформах рендеринг отличается; содержимое галереи проверено соседним тестом';
const SCREENSHOT_OPTIONS = { fullPage: true, animations: 'disabled', caret: 'hide' } as const;

for (const theme of THEMES) {
  test(`галерея, тема ${theme}: все компоненты на месте`, async ({ page }) => {
    await openGallery(page, theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    for (const component of COMPONENTS) {
      const items = itemsOf(page, component);

      expect(await items.count(), `в галерее нет ${component}`).toBeGreaterThan(0);
      await expect(items.first()).toBeVisible();
    }

    // No extra component may appear among the hand-written ones
    const headings = await page.locator('main > section > h2').allTextContents();

    expect([...headings].sort()).toEqual([...COMPONENTS].sort());
    await expect(
      page.getByTestId('gallery-theme').getByRole('radio', { name: theme }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  test(`снимок галереи, тема ${theme}: совпадает с эталоном`, async ({ page }) => {
    test.skip(process.platform !== 'darwin', PIXEL_SKIP_REASON);
    await openGallery(page, theme);
    await expect(page).toHaveScreenshot(`gallery-${theme}.png`, SCREENSHOT_OPTIONS);
  });

  // The default tolerance does not see a change of hue at equal brightness, so this section is also compared with none.
  test(`снимок раздела Color, тема ${theme}: совпадает с эталоном без допуска`, async ({
    page,
  }) => {
    test.skip(process.platform !== 'darwin', PIXEL_SKIP_REASON);
    await openGallery(page, theme);
    const section = page.locator('main > section', {
      has: page.getByRole('heading', { name: 'Color', exact: true }),
    });

    await expect(section).toHaveScreenshot(`color-${theme}.png`, {
      animations: 'disabled',
      caret: 'hide',
      threshold: 0,
      maxDiffPixels: 0,
    });
  });
}

test('снимки тёмной и светлой тем различаются', async ({ page }) => {
  await openGallery(page, 'dark');
  const dark = await page.screenshot({ fullPage: true, animations: 'disabled' });

  await openGallery(page, 'light');
  const light = await page.screenshot({ fullPage: true, animations: 'disabled' });

  expect(dark.equals(light), 'темы дали одинаковые картинки').toBe(false);
});

test('снимок одной темы не принимается за эталон другой', async ({ page }) => {
  test.skip(process.platform !== 'darwin', PIXEL_SKIP_REASON);
  await openGallery(page, 'light');
  await expect(page).not.toHaveScreenshot('gallery-dark.png', SCREENSHOT_OPTIONS);
  await openGallery(page, 'dark');
  await expect(page).not.toHaveScreenshot('gallery-light.png', SCREENSHOT_OPTIONS);
});
