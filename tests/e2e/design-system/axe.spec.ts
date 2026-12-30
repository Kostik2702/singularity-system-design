import { expect, test } from '@playwright/test';
import { THEMES, axeScan, describeViolations, openGallery, openLive } from './support';

// Contrast of text is among the rules axe runs by default, so none is switched on by hand and none is excluded.
for (const theme of THEMES) {
  test(`axe: gallery, ${theme} theme, no serious/critical`, async ({ page }, info) => {
    await openGallery(page, theme);
    const { results, blocking } = await axeScan(page);

    await info.attach(`axe-${theme}.json`, {
      body: JSON.stringify(results.violations, null, 2),
      contentType: 'application/json',
    });
    // The contrast rule must really have run on text nodes, or a clean result proves nothing.
    const contrast = [...results.passes, ...results.violations].find(
      (violation) => violation.id === 'color-contrast',
    );

    expect(contrast, 'the color-contrast rule did not run').toBeDefined();
    expect(contrast?.nodes.length).toBeGreaterThan(20);
    expect(blocking.length, describeViolations(blocking)).toBe(0);
  });

  test(`axe: a live dialog and a tooltip, ${theme} theme, no serious/critical`, async ({
    page,
  }) => {
    await openLive(page, theme);
    await page.getByRole('button', { name: 'Open dialog' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const withDialog = await axeScan(page);

    expect(withDialog.blocking.length, describeViolations(withDialog.blocking)).toBe(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    // A focus set by a script does not open the tooltip, so it is opened by hovering.
    await page.getByRole('button', { name: 'Undo' }).hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
    const withTooltip = await axeScan(page);

    expect(withTooltip.blocking.length, describeViolations(withTooltip.blocking)).toBe(0);
  });
}

for (const theme of THEMES) {
  test(`axe: gallery with an open Select list, ${theme} theme, no serious/critical`, async ({
    page,
  }) => {
    await openGallery(page, theme);
    await page.locator('[data-gallery-show="Select / open (list)"]').click();
    await expect(page.getByRole('listbox')).toBeVisible();
    const { blocking } = await axeScan(page);

    expect(blocking.length, describeViolations(blocking)).toBe(0);
  });
}

test('control: axe fails on deliberately bad contrast', async ({ page }) => {
  await page.setContent(
    '<!doctype html><html lang="en"><head><title>t</title></head><body><main><p style="color:#999;background:#aaa">low contrast</p></main></body></html>',
  );
  const { blocking } = await axeScan(page);

  expect(blocking.map((violation) => violation.id)).toContain('color-contrast');
});
