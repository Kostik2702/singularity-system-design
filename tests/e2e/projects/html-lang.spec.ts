import { expect, test } from '@playwright/test';
import { PERSIST_URL, chooseLanguage, closeSettings, gotoProjects, openSettings } from './support';

// UX-12, критерий 3 / C-06: <html lang> следует языку интерфейса (ожидания - из спецификации: ru, uk, en).
test.describe('html[lang] следует языку интерфейса', () => {
  test('смена языка в настройках меняет lang: en -> ru -> uk -> en', async ({ page }) => {
    await gotoProjects(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    let current: 'en' | 'ru' | 'uk' = 'en';

    for (const lang of ['ru', 'uk', 'en'] as const) {
      await openSettings(page, current);
      await chooseLanguage(page, lang);
      await closeSettings(page);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      current = lang;
    }
  });

  for (const [locale, lang] of [
    ['ru-RU', 'ru'],
    ['uk-UA', 'uk'],
    ['fr-FR', 'en'],
  ] as const) {
    test(`при старте с языком системы ${locale} lang = ${lang}`, async ({ browser }) => {
      const ctx = await browser.newContext({ locale });
      const page = await ctx.newPage();

      await gotoProjects(page);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await ctx.close();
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
