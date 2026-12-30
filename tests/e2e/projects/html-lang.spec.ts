import { expect, test } from '@playwright/test';
import { PERSIST_URL, chooseLanguage, closeSettings, gotoProjects, openSettings } from './support';

test.describe('html[lang] follows the interface language', () => {
  test('a language change in settings changes lang: en → ru → uk → en', async ({ page }) => {
    await gotoProjects(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    let current: 'en' | 'ru' | 'uk' = 'en';

    for (const language of ['ru', 'uk', 'en'] as const) {
      await openSettings(page, current);
      await chooseLanguage(page, language);
      await closeSettings(page);
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      current = language;
    }
  });

  for (const [locale, language] of [
    ['ru-RU', 'ru'],
    ['uk-UA', 'uk'],
    ['fr-FR', 'en'],
  ] as const) {
    test(`starting with the system language ${locale} gives lang = ${language}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ locale });
      const page = await context.newPage();

      await gotoProjects(page);
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await context.close();
    });
  }

  test('negative: the pseudo-language qps does not reach lang, which stays en', async ({
    page,
  }) => {
    await page.goto('/?lang=qps');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('the chosen language and lang survive a page reload', async ({ page }) => {
    await page.goto(PERSIST_URL);
    await openSettings(page);
    await chooseLanguage(page, 'uk');
    await closeSettings(page);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  });
});
