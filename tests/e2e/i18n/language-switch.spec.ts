// SSD-900: смена языка одним шагом и с файлом контрактов. Сценарии S-1, S-2, S-4, S-5, S-7, S-8 тикета; S-3 и S-6 -
// src/i18n/namespaces-switch.test.ts. Ожидания - из FR-1…FR-5; строки - из файлов переводов на диске.
import { expect, test, type Page } from '@playwright/test';
import { placeOf } from '@tests/e2e/contracts/support/page-still';
import {
  AUTH_WORLD,
  enterContracts,
  http,
  openWorld,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';
import { SNAPSHOT_KEY, byTestId } from '@tests/e2e/editor/support';
import { languageBox } from '@tests/e2e/projects/support';
import {
  backButton,
  closeSettings,
  complaints,
  contractsText,
  expectLanguage,
  gate,
  mainText,
  mixedFrames,
  openSettings,
  pick,
  said,
  settingsButton,
  settle,
  view,
  watch,
  watched,
} from './support';

async function openSheet(page: Page, world: World = AUTH_WORLD): Promise<void> {
  await openWorld(page, world);
  await selectEdge(page, 'Web App', 'Auth Service');
}

const PLACES = [
  { place: 'список контрактов', was: 'en', locale: 'en-US', heard: 'List opened: 2 contracts' },
  { place: 'деталь контракта', was: 'ru', locale: 'ru-RU', heard: 'Открыт контракт: Login' },
  { place: 'схема после ухода из вида', was: 'en', locale: 'en-US', heard: null },
] as const;

for (const { place, was, locale, heard } of PLACES) {
  test.describe(`S-1 ${place}, ${was}`, () => {
    test.use({ locale });
    test('смена языка ждёт и файл контрактов', async ({ page }) => {
      const uk = await gate(page, 'contracts', 'uk');

      await openSheet(page);
      await enterContracts(page);

      if (place === 'деталь контракта') {
        await page.locator('[data-row-key="e_web_auth/c1"]').click();
      }

      if (heard === null) {
        await backButton(page).click();
        await expect(byTestId(page, 'contracts-entry')).toBeVisible();
        await expect(said(page)).toHaveCount(0);
      } else {
        await expect(said(page)).toHaveText(heard);
      }

      await openSettings(page, was);
      await watch(page);
      await pick(page, 'uk');
      await expect.poll(uk.reads).toBe(1);
      await settle(page);
      await expectLanguage(page, was);

      if (heard !== null) {
        await expect(said(page)).toHaveText(heard);
      }

      expect((await watched(page)).languages).toEqual([]);

      uk.release();
      await expectLanguage(page, 'uk');
      await settle(page);
      expect(await mixedFrames(page)).toEqual([]);
      const { frames, languages } = await watched(page);

      expect(languages).toEqual(['uk']);

      for (const frame of frames) {
        if (heard === null) {
          expect(frame.said).toBeNull();
        } else {
          expect(frame.said ?? '').toBe(frame.language === 'uk' ? '' : heard);
        }
      }

      await expect(settingsButton(page, 'uk')).toHaveCount(1);

      if (heard !== null) {
        const key = place === 'деталь контракта' ? 'backToList' : 'backToSchema';

        await expect(backButton(page)).toContainText(contractsText('uk', key));
      }

      expect(uk.reads()).toBe(1);
    });
  });
}

test.describe('экран на английском', () => {
  test.use({ locale: 'en-US' });

  test('S-2 вид «Контракты» открыли, пока смена языка ждёт основной файл', async ({ page }) => {
    const base = await gate(page, 'main', 'uk');
    const uk = await gate(page, 'contracts', 'uk');

    await openSheet(page);
    await openSettings(page, 'en');
    await watch(page);
    await pick(page, 'uk');
    await closeSettings(page);
    await enterContracts(page);
    await expect(backButton(page)).toContainText(contractsText('en', 'backToSchema'));
    expect([base.reads(), uk.reads()]).toEqual([1, 0]);
    base.release();
    await expect.poll(uk.reads).toBe(1); // основной файл пришёл: спрошен следующий
    await settle(page);
    await expectLanguage(page, 'en');
    await expect(settingsButton(page, 'en')).toHaveCount(1);
    uk.release();
    await expectLanguage(page, 'uk');
    await expect(backButton(page)).toContainText(contractsText('uk', 'backToSchema'));
    await settle(page);
    expect(await mixedFrames(page, { firstEntry: true })).toEqual([]);
    expect((await watched(page)).languages).toEqual(['uk']);
  });

  test('S-4 вид «Контракты» не открывали, его файлы не читаются', async ({ page }) => {
    const asked: string[] = [];

    page.on('request', (request) => {
      const found = /\/locales\/contracts\/(\w+)\.json/.exec(request.url());

      if (found) {
        asked.push(found[1]!);
      }
    });
    await openSheet(page);
    await openSettings(page, 'en');

    for (const language of ['uk', 'ru'] as const) {
      await pick(page, language);
      await expectLanguage(page, language);
    }

    await closeSettings(page);
    await settle(page);
    expect(asked).toEqual([]);
    await enterContracts(page);
    await expect(backButton(page)).toContainText(contractsText('ru', 'backToSchema'));
    expect(asked.sort()).toEqual(['en', 'ru']); // и контроль: тот же поиск находит запросы
  });

  test('S-7 файл контрактов молчит, а настройка уже записана', async ({ page }) => {
    const uk = await gate(page, 'contracts', 'uk');

    await openSheet(page);
    await enterContracts(page);
    await openSettings(page, 'en');
    await watch(page);
    await pick(page, 'uk');
    const onDisk = () =>
      page.evaluate((key) => {
        const snap = JSON.parse(sessionStorage.getItem(key)!) as {
          nodes: { path: string; data?: string }[];
        };
        const file = snap.nodes.find((node) => node.path.endsWith('/settings.json'));

        return file && (JSON.parse(atob(file.data!)) as { language: string }).language;
      }, SNAPSHOT_KEY);

    await expect.poll(onDisk).toBe('uk');
    await expect.poll(uk.reads).toBe(1);
    await closeSettings(page);
    await page.locator('[data-row-key="e_web_auth/c1"]').click();
    await expect(said(page)).toHaveText('Contract opened: Login');
    await settle(page);
    expect(await mixedFrames(page)).toEqual([]);
    expect((await watched(page)).languages).toEqual([]);
    await expectLanguage(page, 'en');

    await page.reload();
    await expect(byTestId(page, 'project-row').first()).toBeVisible();
    await expectLanguage(page, 'uk');
    await expect(byTestId(page, 'create-project')).toContainText(
      mainText('uk', 'projects.createProject'),
    );
    expect(uk.reads()).toBe(1);
  });

  const many: World = {
    ...AUTH_WORLD,
    contracts: {
      e_web_auth: Array.from({ length: 60 }, (_, i) =>
        http(`c${i + 1}`, { title: `T${i + 1}`, description: 'long line\n'.repeat(40) }),
      ),
    },
  };

  for (const place of ['список контрактов', 'деталь другого контракта'] as const) {
    test(`S-8 ${place}: смена языка сама ничего не объявляет, не прокручивает и не уводит фокус`, async ({
      page,
    }) => {
      await openWorld(page, many, { viewport: { width: 1280, height: 600 } });
      await selectEdge(page, 'Web App', 'Auth Service');
      await enterContracts(page);
      await page.getByRole('button', { name: 'Add contract' }).first().click();
      await expect(said(page)).toHaveText('Contract opened: GET');
      await page.locator('[data-testid=btn-undo]:visible').click();
      await expect(said(page)).toHaveText('Contract deleted');

      if (place === 'деталь другого контракта') {
        await page.locator('[data-row-key="e_web_auth/c5"]').click();
        await expect(said(page)).toHaveText('Contract opened: T5');
      }

      const scrollTo = await view(page).evaluate((from) => {
        let area: Element = from;

        while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
          area = area.parentElement!;
        }

        // не до упора: высота перевода другая
        area.scrollTop = Math.min(300, (area.scrollHeight - area.clientHeight) / 2);

        return Math.round(area.scrollTop);
      });

      expect(scrollTo).toBeGreaterThan(50);
      await openSettings(page, 'en');
      const before = (await placeOf(view(page))).area.top;

      expect(before).toBeGreaterThan(50);
      await watch(page);
      await pick(page, 'uk');
      await expectLanguage(page, 'uk');
      await settle(page);

      const { frames, focused } = await watched(page);

      expect(
        frames.filter((frame) => frame.language === 'uk').map((frame) => frame.said ?? ''),
      ).toContain('');
      expect(
        frames.filter((frame) => frame.language === 'uk' && (frame.said ?? '') !== ''),
      ).toEqual([]);
      expect(focused.length).toBeGreaterThan(0); // контроль: переходы фокуса записываются
      expect(focused.filter((place) => place.startsWith('view'))).toEqual([]);
      await expect(languageBox(page)).toBeFocused();
      expect((await placeOf(view(page))).area.top).toBe(before);
    });
  }
});

test.describe('экран на русском', () => {
  test.use({ locale: 'ru-RU' });

  test('S-5 файл контрактов не загрузился при смене языка', async ({ page }) => {
    const heard = complaints(page, 'uk');
    const uk = await gate(page, 'contracts', 'uk');

    uk.set('abort');
    await openSheet(page);
    await enterContracts(page);
    await openSettings(page, 'ru');
    await pick(page, 'uk');
    await expectLanguage(page, 'uk');
    await expect(
      page.getByRole('dialog', { name: mainText('uk', 'settings.title') }),
    ).toBeVisible();
    await expect(settingsButton(page, 'uk')).toHaveCount(1);
    await expect(backButton(page)).toContainText(contractsText('en', 'backToSchema'));
    await settle(page);
    expect(uk.reads()).toBe(1);
    expect(heard.told).toHaveLength(1);
    expect(heard.unhandled).toEqual([]);

    await closeSettings(page);
    await backButton(page).click();
    await expect(byTestId(page, 'contracts-entry')).toBeVisible();
    await enterContracts(page);
    await expect(backButton(page)).toContainText(contractsText('en', 'backToSchema'));
    await expect(page.locator('[data-row-key]')).toHaveCount(2);
    await settle(page);
    expect(heard.unhandled).toEqual([]);

    uk.set('pass');
    await openSettings(page, 'uk');
    await pick(page, 'ru');
    await expectLanguage(page, 'ru');
    await watch(page);
    await pick(page, 'uk');
    await expectLanguage(page, 'uk');
    await expect(backButton(page)).toContainText(contractsText('uk', 'backToSchema'));
    await settle(page);
    expect(await mixedFrames(page)).toEqual([]);
    expect(heard.unhandled).toEqual([]);
  });
});
