// SSD-466 CT-T1 (S-18.1 base, FR-115): the `contracts` namespace is loaded on demand, one request per language,
// and follows the language switch. Expected strings come from the locale files read from disk, not from the loader.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

function file(language: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(
      new URL(`../../../src/i18n/locales/contracts/${language}.json`, import.meta.url),
      'utf8',
    ),
  ) as Record<string, unknown>;
}

function contractsRequests(urls: string[]) {
  return urls.filter((url) => /\/locales\/contracts\/(en|ru|uk)\.json/.test(url));
}

function pageLanguage(url: string) {
  return /contracts\/(en|ru|uk)\.json/.exec(url)![1]!;
}

async function setup(page: Page) {
  const urls: string[] = [];

  page.on('request', (request) => urls.push(request.url()));
  await page.goto('/');
  await expect(page.getByTestId('create-project')).toBeVisible();
  await page.waitForLoadState('networkidle');

  return urls;
}

test('список проектов не запрашивает пространство contracts; контроль: основные переводы запрошены', async ({
  page,
}) => {
  const urls = await setup(page);

  // control: the same query finds a specimen
  expect(urls.some((url) => /\/i18n\/locales\/(en|ru|uk)\.json/.test(url))).toBe(true);
  expect(contractsRequests(urls)).toEqual([]);
});

const I18N = '/src/i18n/index.ts';

function bundles(page: Page) {
  return page.evaluate(async (path) => {
    const { i18n } = await import(/* @vite-ignore */ path);

    return Object.fromEntries(
      (['en', 'ru', 'uk'] as const).map((language) => [
        language,
        i18n.hasResourceBundle(language, 'contracts')
          ? i18n.getResourceBundle(language, 'contracts')
          : null,
      ]),
    );
  }, I18N);
}

function ensure(page: Page) {
  return page.evaluate(async (path) => {
    const { ensureContractsNamespace } = await import(/* @vite-ignore */ path);

    await ensureContractsNamespace();
  }, I18N);
}

function change(page: Page, chosenLanguage: string) {
  return page.evaluate(
    async ([path, language]) => {
      const { i18n } = await import(/* @vite-ignore */ path);

      await i18n.changeLanguage(language);
    },
    [I18N, chosenLanguage] as const,
  );
}

test('смена языка без загрузчика пространство не грузит; загрузчик грузит en и текущий язык отдельными запросами', async ({
  page,
}) => {
  const urls = await setup(page);

  expect(await bundles(page)).toEqual({ en: null, ru: null, uk: null });
  await change(page, 'uk');
  await page.waitForLoadState('networkidle');
  expect(contractsRequests(urls)).toEqual([]); // nothing follows the language until the loader is called
  expect(await bundles(page)).toEqual({ en: null, ru: null, uk: null });

  await ensure(page);
  expect(contractsRequests(urls).map(pageLanguage).sort()).toEqual(['en', 'uk']);
  expect(await bundles(page)).toEqual({ en: file('en'), ru: null, uk: file('uk') }); // ru not asked for

  await ensure(page);
  await ensure(page);
  expect(contractsRequests(urls).map(pageLanguage).sort()).toEqual(['en', 'uk']); // repeated calls load nothing again
});

test('после загрузки пространство следует за языком: ru подгружается при смене, возврат — без запроса', async ({
  page,
}) => {
  const urls = await setup(page);

  await ensure(page);
  expect(contractsRequests(urls).map(pageLanguage)).toEqual(['en']);
  await change(page, 'ru');
  await expect.poll(() => contractsRequests(urls).map(pageLanguage).sort()).toEqual(['en', 'ru']);
  await expect.poll(async () => (await bundles(page)).ru).toEqual(file('ru'));
  await change(page, 'uk');
  await expect
    .poll(() => contractsRequests(urls).map(pageLanguage).sort())
    .toEqual(['en', 'ru', 'uk']);
  await expect.poll(async () => (await bundles(page)).uk).toEqual(file('uk'));
  await change(page, 'en');
  await change(page, 'ru');
  await page.waitForLoadState('networkidle');
  // back and forth: no further requests
  expect(contractsRequests(urls).map(pageLanguage).sort()).toEqual(['en', 'ru', 'uk']);
});
