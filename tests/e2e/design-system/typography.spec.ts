import { expect, test } from '@playwright/test';
import { THEMES, itemsOf, openGallery } from './support';

// SSD-134: раздел Typography показывает ровно шесть размеров текста. Юнит-тесты не ловят
// пропавшую строку галереи, поэтому размер читается из getComputedStyle живой страницы.
const EXPECTED = [
  ['display', 28],
  ['title', 15],
  ['lead', 14],
  ['body', 13],
  ['caption', 12],
  ['key', 11],
] as const;

for (const theme of THEMES) {
  test(`раздел Typography, тема ${theme}: шесть размеров текста видны и равны заявленным`, async ({
    page,
  }) => {
    await openGallery(page, theme);
    const section = page.locator('main > section', {
      has: page.locator('h2', { hasText: /^Typography$/ }),
    });
    const samples = section.locator('[data-text-token]');

    await expect(samples).toHaveCount(EXPECTED.length);
    expect(await itemsOf(page, 'Typography').count()).toBe(EXPECTED.length);

    const actual = await samples.evaluateAll((elements) =>
      elements.map((element) => [
        element.getAttribute('data-text-token'),
        getComputedStyle(element).fontSize,
      ]),
    );

    expect(actual).toEqual(EXPECTED.map(([token, px]) => [token, `${px}px`]));

    for (const [token] of EXPECTED) {
      await expect(section.locator(`[data-text-token="${token}"]`), token).toBeVisible();
    }
  });
}
