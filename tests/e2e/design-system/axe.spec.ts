import { expect, test } from '@playwright/test';
import { THEMES, axeScan, describeViolations, openGallery, openLive } from './support';

// П2 / К2: axe без нарушений serious/critical в обеих темах. Ни одно правило и ни одна область
// не исключены; контраст текста (color-contrast, 4,5:1) входит в набор правил по умолчанию.
for (const theme of THEMES) {
  test(`axe: галерея, тема ${theme}, нет serious/critical`, async ({ page }, info) => {
    await openGallery(page, theme);
    const { results, blocking } = await axeScan(page);

    await info.attach(`axe-${theme}.json`, {
      body: JSON.stringify(results.violations, null, 2),
      contentType: 'application/json',
    });
    // правило контраста действительно выполнялось на текстовых узлах
    const contrast = [...results.passes, ...results.violations].find(
      (violation) => violation.id === 'color-contrast',
    );

    expect(contrast, 'правило color-contrast не выполнялось').toBeDefined();
    expect(contrast?.nodes.length).toBeGreaterThan(20);
    expect(blocking.length, describeViolations(blocking)).toBe(0);
  });

  test(`axe: живое окно и подсказка, тема ${theme}, нет serious/critical`, async ({ page }) => {
    await openLive(page, theme);
    await page.getByRole('button', { name: 'Open dialog' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const withDialog = await axeScan(page);

    expect(withDialog.blocking.length, describeViolations(withDialog.blocking)).toBe(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    // UX-07: подсказка по фокусу только после Tab (программный focus() её не открывает) — открываем наведением.
    await page.getByRole('button', { name: 'Undo' }).hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
    const withTooltip = await axeScan(page);

    expect(withTooltip.blocking.length, describeViolations(withTooltip.blocking)).toBe(0);
  });
}

for (const theme of THEMES) {
  test(`axe: галерея с открытым списком Select, тема ${theme}, нет serious/critical`, async ({
    page,
  }) => {
    await openGallery(page, theme);
    await page.locator('[data-gallery-show="Select / open (list)"]').click();
    await expect(page.getByRole('listbox')).toBeVisible();
    const { blocking } = await axeScan(page);

    expect(blocking.length, describeViolations(blocking)).toBe(0);
  });
}

test('контроль: axe краснеет на заведомо плохом контрасте', async ({ page }) => {
  await page.setContent(
    '<!doctype html><html lang="en"><head><title>t</title></head><body><main><p style="color:#999;background:#aaa">low contrast</p></main></body></html>',
  );
  const { blocking } = await axeScan(page);

  expect(blocking.map((violation) => violation.id)).toContain('color-contrast');
});
