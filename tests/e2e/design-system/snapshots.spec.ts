import { expect, test } from '@playwright/test';
import { COMPONENTS, THEMES, itemsOf, openGallery } from './support';

// Pixels are compared only on macOS: the references were taken on darwin and Linux draws fonts differently.
const PIXEL_SKIP_REASON =
  'сравнение пикселей с эталоном только на macOS (darwin): эталоны сняты на darwin, на других платформах рендеринг отличается; содержимое галереи проверено соседним тестом';
const SCREENSHOT_OPTIONS = { fullPage: true, animations: 'disabled', caret: 'hide' } as const;

for (const theme of THEMES) {
  test(`gallery, ${theme} theme: all components are there`, async ({ page }) => {
    await openGallery(page, theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    for (const component of COMPONENTS) {
      const items = itemsOf(page, component);

      expect(await items.count(), `the gallery has no ${component}`).toBeGreaterThan(0);
      await expect(items.first()).toBeVisible();
    }

    // No extra component may appear among the hand-written ones
    const headings = await page.locator('main > section > h2').allTextContents();

    expect([...headings].sort()).toEqual([...COMPONENTS].sort());
    await expect(
      page.getByTestId('gallery-theme').getByRole('radio', { name: theme }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  test(`gallery screenshot, ${theme} theme: matches the reference`, async ({ page }) => {
    test.skip(process.platform !== 'darwin', PIXEL_SKIP_REASON);
    await openGallery(page, theme);
    await expect(page).toHaveScreenshot(`gallery-${theme}.png`, SCREENSHOT_OPTIONS);
  });

  // The default tolerance does not see a change of hue at equal brightness, so this section is also compared with none.
  test(`Color section screenshot, ${theme} theme: matches the reference with no tolerance`, async ({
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

test('the dark and light theme screenshots differ', async ({ page }) => {
  await openGallery(page, 'dark');
  const dark = await page.screenshot({ fullPage: true, animations: 'disabled' });

  await openGallery(page, 'light');
  const light = await page.screenshot({ fullPage: true, animations: 'disabled' });

  expect(dark.equals(light), 'the themes produced identical images').toBe(false);
});

test('a screenshot of one theme is not accepted as the reference of the other', async ({
  page,
}) => {
  test.skip(process.platform !== 'darwin', PIXEL_SKIP_REASON);
  await openGallery(page, 'light');
  await expect(page).not.toHaveScreenshot('gallery-dark.png', SCREENSHOT_OPTIONS);
  await openGallery(page, 'dark');
  await expect(page).not.toHaveScreenshot('gallery-light.png', SCREENSHOT_OPTIONS);
});
