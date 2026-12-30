// A language switches in one step, together with the contracts file. The loading rules alone are in
// src/i18n/namespaces-switch.test.ts. Strings come from the locale files on disk.
import { expect, test, type Page } from '@playwright/test';
import { placeOf } from '@tests/e2e/contracts/support/page-still';
import {
  AUTH_WORLD,
  enterContracts,
  openWorld,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';
import { SNAPSHOT_KEY, byTestId } from '@tests/e2e/editor/support';
import { languageBox } from '@tests/e2e/projects/support';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { contractsView } from '@tests/e2e/contracts/support/rows';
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

/** Puts the view announcement into the state the language switch will find it in. */
async function leaveAt(page: Page, place: string, heard: string | null): Promise<void> {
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
}

async function expectStillSaid(page: Page, heard: string | null): Promise<void> {
  if (heard !== null) {
    await expect(said(page)).toHaveText(heard);
  }
}

function expectFramesSaid(
  frames: Awaited<ReturnType<typeof watched>>['frames'],
  heard: string | null,
): void {
  for (const frame of frames) {
    if (heard === null) {
      expect(frame.said).toBeNull();
    } else {
      expect(frame.said ?? '').toBe(frame.language === 'uk' ? '' : heard);
    }
  }
}

for (const { place, was, locale, heard } of PLACES) {
  test.describe(`S-1 ${place}, ${was}`, () => {
    test.use({ locale });

    test('смена языка ждёт и файл контрактов', async ({ page }) => {
      const uk = await gate(page, 'contracts', 'uk');

      await openSheet(page);
      await enterContracts(page);

      await leaveAt(page, place, heard);

      await openSettings(page, was);
      await watch(page);
      await pick(page, 'uk');
      await expect.poll(uk.reads).toBe(1);
      await settle(page);
      await expectLanguage(page, was);

      await expectStillSaid(page, heard);
      expect((await watched(page)).languages).toEqual([]);

      uk.release();
      await expectLanguage(page, 'uk');
      await settle(page);
      expect(await mixedFrames(page)).toEqual([]);
      const { frames, languages } = await watched(page);

      expect(languages).toEqual(['uk']);

      expectFramesSaid(frames, heard);

      await expect(settingsButton(page, 'uk')).toHaveCount(1);

      if (heard !== null) {
        const key = place === 'деталь контракта' ? 'backToList' : 'backToSchema';

        await expect(backButton(page)).toContainText(contractsText('uk', key));
      }

      expect(uk.reads()).toBe(1);
    });
  });
}

/** Scrolls the view and returns by how much. */
function scrollAway(page: Page): Promise<number> {
  return contractsView(page).evaluate((from) => {
    let area: Element = from;

    while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
      area = area.parentElement!;
    }

    // Not to the end: the height of the translation differs
    area.scrollTop = Math.min(300, (area.scrollHeight - area.clientHeight) / 2);

    return Math.round(area.scrollTop);
  });
}

/** In frames of the new language the announcement is only cleared: there are empty ones and no filled one. */
function expectOnlyCleared(frames: Awaited<ReturnType<typeof watched>>['frames']): void {
  const translated = frames.filter((frame) => frame.language === 'uk');

  expect(translated.map((frame) => frame.said ?? '')).toContain('');
  expect(translated.filter((frame) => (frame.said ?? '') !== '')).toEqual([]);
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
    await expect.poll(uk.reads).toBe(1); // The main file came: the next one is asked for
    await settle(page);
    await expectLanguage(page, 'en');
    await expect(settingsButton(page, 'en')).toHaveCount(1);
    uk.release();
    await expectLanguage(page, 'uk');
    await expect(backButton(page)).toContainText(contractsText('uk', 'backToSchema'));
    await settle(page);
    expect(await mixedFrames(page, { isFirstEntry: true })).toEqual([]);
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
    expect(asked.sort()).toEqual(['en', 'ru']); // And the control: the same search finds the requests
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
        createHttpEntry(`c${i + 1}`, { title: `T${i + 1}`, description: 'long line\n'.repeat(40) }),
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

      const scrollTo = await scrollAway(page);

      expect(scrollTo).toBeGreaterThan(50);
      await openSettings(page, 'en');
      const before = (await placeOf(contractsView(page))).area.top;

      expect(before).toBeGreaterThan(50);
      await watch(page);
      await pick(page, 'uk');
      await expectLanguage(page, 'uk');
      await settle(page);

      const { frames, focused } = await watched(page);

      expectOnlyCleared(frames);
      expect(focused.length).toBeGreaterThan(0); // Control: focus moves are recorded
      expect(focused.filter((place) => place.startsWith('view'))).toEqual([]);
      await expect(languageBox(page)).toBeFocused();
      expect((await placeOf(contractsView(page))).area.top).toBe(before);
    });
  }
});

/** Switches the language to Ukrainian while its contracts file is refused. */
async function switchRefused(page: Page) {
  const heard = complaints(page, 'uk');
  const uk = await gate(page, 'contracts', 'uk');

  uk.set('abort');
  await openSheet(page);
  await enterContracts(page);
  await openSettings(page, 'ru');
  await pick(page, 'uk');
  await expectLanguage(page, 'uk');

  return { heard, uk };
}

test.describe('экран на русском', () => {
  test.use({ locale: 'ru-RU' });

  test('S-5 файл контрактов не загрузился при смене языка', async ({ page }) => {
    const { heard, uk } = await switchRefused(page);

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
  });

  test('S-5 после отказа следующая смена языка берёт файл контрактов', async ({ page }) => {
    const { heard, uk } = await switchRefused(page);

    await settle(page);

    await closeSettings(page);
    await backButton(page).click();
    await expect(byTestId(page, 'contracts-entry')).toBeVisible();
    await enterContracts(page);
    await settle(page);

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
