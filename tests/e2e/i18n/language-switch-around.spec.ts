// What goes on around a language switch: leaving the view, another schema while waiting, going back, "Undo" in the
// announcement, typing, a repeated refusal, export.
import { expect, test, type Page } from '@playwright/test';
import { exportVia } from '@tests/fixtures/contracts/states';
import {
  AUTH_WORLD,
  enterContracts,
  openWorld,
  selectEdge,
} from '@tests/e2e/contracts/support/world';
import { byTestId } from '@tests/e2e/editor/support';
import { asText, writtenFiles } from '@tests/e2e/export/support';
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
  rawKeys,
  said,
  settingsButton,
  settle,
  view,
  watch,
  watched,
} from './support';

test.use({ locale: 'en-US' });

async function openView(page: Page): Promise<void> {
  await openWorld(page, AUTH_WORLD);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
}

function title(page: Page) {
  return page.getByRole('textbox', { name: /^(Title|Назва)$/ });
}

test('ушли из вида и открыли другую схему, пока файл стоит: язык сменился один раз', async ({
  page,
}) => {
  const uk = await gate(page, 'contracts', 'uk');

  await openView(page);
  await openSettings(page, 'en');
  await watch(page);
  await pick(page, 'uk');
  await closeSettings(page);
  await backButton(page).click();
  await byTestId(page, 'create-schema').click();
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'schema-item')).toHaveCount(2);
  await expect(byTestId(page, 'canvas-node')).toHaveCount(0);
  await expect.poll(uk.reads).toBe(1);
  await settle(page);
  expect((await watched(page)).languages).toEqual([]);
  uk.release();
  await expectLanguage(page, 'uk');
  await settle(page);
  expect(await mixedFrames(page)).toEqual([]);
  expect((await watched(page)).languages).toEqual(['uk']);
  await byTestId(page, 'schema-item').first().click();
  await expect(byTestId(page, 'canvas-node')).toHaveCount(3);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(page.locator('[data-row-key]')).toHaveCount(2);
  await expect(backButton(page)).toContainText(contractsText('uk', 'backToSchema'));
});

test('uk, пока файл стоит, и сразу обратно en: файл пришёл позже, экран остался на en', async ({
  page,
}) => {
  const uk = await gate(page, 'contracts', 'uk');

  await openView(page);
  await openSettings(page, 'en');
  await watch(page);
  await pick(page, 'uk');
  await expect.poll(uk.reads).toBe(1);
  await pick(page, 'en');
  const came = page.waitForResponse(/\/locales\/contracts\/uk\.json/);

  uk.release();
  await (await came).finished();
  await settle(page);
  await expectLanguage(page, 'en');
  expect((await watched(page)).languages.filter((language) => language !== 'en')).toEqual([]);
  expect(await mixedFrames(page)).toEqual([]);
  await pick(page, 'uk');
  await expectLanguage(page, 'uk');
  expect(uk.reads()).toBe(1);
});

test('«Отменить» на экране: язык убирает объявление, Ctrl+Z возвращает контракт', async ({
  page,
}) => {
  await openView(page);
  await page.locator('[data-row-key="e_web_auth/c1"]').click();
  await page.getByRole('button', { name: 'Delete contract', exact: true }).click();
  await expect(said(page)).toHaveText('Contract deletedUndo');
  await openSettings(page, 'en');
  await watch(page);
  await pick(page, 'uk');
  await expectLanguage(page, 'uk');
  await settle(page);
  const { frames, focused } = await watched(page);

  expect(frames[0]!.said).toBe('Contract deletedUndo'); // control: the announcement has not timed out yet
  expect(frames.filter((frame) => frame.language === 'uk' && (frame.said ?? '') !== '')).toEqual(
    [],
  );
  expect(focused.filter((place) => place.startsWith('view'))).toEqual([]);
  await closeSettings(page);
  await expect(settingsButton(page, 'uk')).toBeFocused();
  await expect(page.locator('[data-row-key]')).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('[data-row-key]')).toHaveCount(2);
});

test('язык сменился, пока печатают в поле: набранное, каретка и фокус на месте', async ({
  page,
}) => {
  const uk = await gate(page, 'contracts', 'uk');

  await openView(page);
  await page.locator('[data-row-key="e_web_auth/c1"]').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await openSettings(page, 'en');
  await pick(page, 'uk');
  await expect.poll(uk.reads).toBe(1);
  await closeSettings(page);
  await title(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('XY');
  await page.keyboard.press('ArrowLeft');
  uk.release();
  await expectLanguage(page, 'uk');
  await settle(page);
  await expect(title(page)).toBeFocused();
  await expect(title(page)).toHaveValue('LoginXY');
  await page.keyboard.type('-');
  await expect(title(page)).toHaveValue('LoginX-Y');
});

test('файл отказывает дважды: на каждый выбор одно чтение и одна запись', async ({ page }) => {
  const heard = complaints(page, 'uk');
  const uk = await gate(page, 'contracts', 'uk');

  uk.set('abort');
  await openView(page);
  await openSettings(page, 'en');

  for (const times of [1, 2]) {
    await pick(page, 'uk');
    await expectLanguage(page, 'uk');
    await settle(page);
    expect([uk.reads(), heard.told.length]).toEqual([times, times]);
    await pick(page, 'en');
    await expectLanguage(page, 'en');
  }

  expect(heard.unhandled).toEqual([]);
});

test('выгрузка, пока смена языка ждёт файл: весь файл на языке экрана', async ({ page }) => {
  const uk = await gate(page, 'contracts', 'uk');

  await openView(page);
  await openSettings(page, 'en');
  await pick(page, 'uk');
  await closeSettings(page);
  await expect.poll(uk.reads).toBe(1);
  expect(
    (await exportVia(page, 'currentDiagram', { format: 'markdown', language: 'en' })).error,
  ).toBeNull();
  const text = asText((await writtenFiles(page, '.md'))[0]!);
  const headings = text.match(/^#+ .+$/gm)!.map((line) => line.replace(/^#+ /, ''));

  expect(headings).toContain(mainText('en', 'export.markdown.edges'));
  expect(headings).toContain(contractsText('en', 'export.section'));
  expect(text).not.toMatch(/[а-яіїє]/i);
  uk.release();
  await expectLanguage(page, 'uk');
});

async function expectEmptyPlace(page: Page): Promise<void> {
  await expect(byTestId(page, 'contracts-pending')).toBeVisible();
  await expect(byTestId(page, 'contracts-pending')).toBeEmpty();
  await expect(view(page)).toHaveCount(0);
}

test.describe('экран на русском', () => {
  test.use({ locale: 'ru-RU' });

  test('отказали файлы ru и en: место вида пустое, ключей нет, выход есть, потом вид на русском', async ({
    page,
  }) => {
    const heard = complaints(page, 'ru');
    const files = [await gate(page, 'contracts', 'ru'), await gate(page, 'contracts', 'en')];

    files.forEach((file) => file.set('abort'));
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await byTestId(page, 'contracts-entry').click();
    // not "one": in development StrictMode enters the view twice and writes the reason twice
    await expect.poll(() => heard.told.length).toBeGreaterThan(0);
    await settle(page);
    expect(await rawKeys(page)).toEqual([]);
    await expectEmptyPlace(page);
    expect(files.map((file) => file.reads())).toEqual([1, 1]);
    expect(heard.unhandled).toEqual([]);

    // the view button is gone with its strings; the way out is "To projects" in the header
    await page.getByRole('button', { name: mainText('ru', 'common.backToProjects') }).click();
    await expect(byTestId(page, 'project-row').first()).toBeVisible();
    files.forEach((file) => file.set('pass'));
    await byTestId(page, 'project-row').first().click();
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await expect(backButton(page)).toContainText(contractsText('ru', 'backToSchema'));
    await expect(page.locator('[data-row-key]')).toHaveCount(2);
    await expectLanguage(page, 'ru');
    expect(heard.unhandled).toEqual([]);
  });
});
