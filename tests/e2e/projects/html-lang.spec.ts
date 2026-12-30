import { expect, test } from '@playwright/test';
import { PERSIST_URL, chooseLanguage, closeSettings, gotoProjects, openSettings } from './support';

// UX-12, критерий 3 / C-06: <html lang> следует языку интерфейса (ожидания - из спецификации: ru, uk, en).
test.describe('html[lang] следует языку интерфейса', () => {
  test('смена языка в настройках меняет lang: en -> ru -> uk -> en', async ({ page }) => {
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
    test(`при старте с языком системы ${locale} lang = ${language}`, async ({ browser }) => {
      const context = await browser.newContext({ locale });
      const page = await context.newPage();

      await gotoProjects(page);
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await context.close();
    });
  }

  test('negative: псевдоязык qps не попадает в lang, остаётся en', async ({ page }) => {
    await page.goto('/?lang=qps');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('после перезагрузки выбранный язык и lang сохраняются', async ({ page }) => {
    await page.goto(PERSIST_URL);
    await openSettings(page);
    await chooseLanguage(page, 'uk');
    await closeSettings(page);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  });
});
