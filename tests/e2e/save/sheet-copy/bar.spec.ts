/// <reference lib="dom" />
// Another program changes the sheet of the open diagram: the person's next save keeps that version in a copy and says
// where. With SHOTS=<dir> the screens are saved for the eyes.
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  buildAppFirst,
  expectFakeComplete,
  holdWrites,
  releaseWrites,
  requestClose,
} from '@tests/e2e/platform/support';
import { contracts, destroyed } from '@tests/e2e/save/foreign-support';
import { lay, nudge, start, storedX } from '@tests/e2e/save/sheet-over-contracts/support';
import type { Place } from '@tests/e2e/save/sheet-over-contracts/support';
import { byTestId, expectState, saveButton, schemaItem } from '@tests/e2e/save/support';
import {
  FOREIGN,
  LANGUAGES,
  THEMES,
  TWICE,
  WORDS,
  addContract,
  allBars,
  barOf,
  chooseLanguage,
  copiesIn,
  editIn,
  enterView,
  expectWhole,
  nodesOnDisk,
  sheetCopies,
  toList,
} from './support';

const LONGEST = { folder: 'p'.repeat(200), file: 's'.repeat(200) };
const ORDINARY = { folder: 'the-shop-of-a-long-name', file: 'orders-and-payments-of-the-shop' };
/** The yellow area takes at most this part of the height of the window, and scrolls. */
const AREA_SHARE = 0.317;
const SHOTS = process.env['SHOTS'];

test.use({ colorScheme: 'light' });

buildAppFirst();

test.afterEach(async ({ page }) => expectFakeComplete(page));

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: 'disabled' });
  }
}

/** The only copy of the sheet holds these bytes; gives its path. */
async function onlyCopy(page: Page, place: Place, text: string): Promise<string> {
  await expect
    .poll(async () => (await sheetCopies(page, place)).length, { timeout: 10_000 })
    .toBe(1);
  const [[path, lies] = ['no copy', '']] = await sheetCopies(page, place);

  expect(lies).toBe(text);

  return path;
}

async function press(page: Page, how: 'autosave' | 'button' | 'keys'): Promise<void> {
  if (how !== 'autosave') {
    await expectState(page, 'dirty');
  }

  if (how === 'button') {
    await saveButton(page).click();
  }

  if (how === 'keys') {
    await page.keyboard.press('ControlOrMeta+s');
  }

  await expectState(page, 'saved', 15_000);
}

for (const { language, view, how } of [
  { language: 'ru', view: 'diagram', how: 'autosave' },
  { language: 'en', view: 'contracts', how: 'button' },
  { language: 'uk', view: 'diagram', how: 'keys' },
  { language: 'ru', view: 'contracts', how: 'autosave' },
  { language: 'en', view: 'diagram', how: 'button' },
  { language: 'uk', view: 'contracts', how: 'autosave' },
] as const) {
  test(`${language}, over the ${view}, saved by ${how}: one copy, one bar, closed for good`, async ({
    page,
  }) => {
    const place = await start(page, { language, autosave: how === 'autosave' });

    await enterView(page, view);
    await lay(page, place, { [place.sheetPath]: FOREIGN });
    await editIn(page, { view, language, count: 1 });
    await press(page, how);
    const path = await onlyCopy(page, place, FOREIGN);
    const bar = barOf(page, path);

    await expect(bar).toHaveCount(1);
    await expect(bar).toContainText(WORDS[language].changed(path));
    await expectWhole(page, bar);
    expect(await nodesOnDisk(page, place)).toEqual(['Web App', 'Billing']);
    await shot(page, `one-${language}-${view}`);
    await bar.getByRole('button', { name: WORDS[language].dismiss, exact: true }).click();
    await editIn(page, { view, language, count: 2 });
    await press(page, how);

    await expect(allBars(page)).toHaveCount(0);
    await onlyCopy(page, place, FOREIGN);
  });
}

for (const language of LANGUAGES) {
  test(`${language}: a key that stood twice at the opening is told by the first save, in the language chosen later`, async ({
    page,
  }) => {
    const next = LANGUAGES[(LANGUAGES.indexOf(language) + 1) % LANGUAGES.length] ?? 'en';
    const place = await start(page, { language });

    await schemaItem(page, 'Zulu').click();
    await expect(schemaItem(page, 'Zulu')).toHaveAttribute('data-active', 'true');
    await lay(page, place, { [place.sheetPath]: TWICE });
    await schemaItem(page, 'Xray').click();
    await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Web App' })).toBeVisible();
    await expect(allBars(page)).toHaveCount(0);
    await nudge(page);
    const path = await onlyCopy(page, place, TWICE);
    const bar = barOf(page, path);

    await expect(bar).toContainText(WORDS[language].repeated(path));
    await shot(page, `repeated-${language}`);
    await chooseLanguage(page, next);

    await expect(bar).toHaveCount(1);
    await expect(bar).toContainText(WORDS[next].repeated(path));
  });
}

/** Both files of Xray are changed by another program, and one edit goes over both. */
async function bothOver(page: Page, options: Parameters<typeof start>[1]) {
  const place = await start(page, options);
  const theirs = contracts('sch_x', '/theirs');

  await page.setViewportSize({ width: 960, height: 600 });
  await enterView(page, 'contracts');
  await lay(page, place, { [place.sheetPath]: FOREIGN, [place.contractsPath]: theirs });
  await addContract(page, 'ru', '/new');
  await expect.poll(async () => (await copiesIn(page, place)).length, { timeout: 15_000 }).toBe(2);
  await toList(page, 'ru');
  const ofSheet = await onlyCopy(page, place, FOREIGN);
  const [ofContracts = 'no copy'] = (await copiesIn(page, place))
    .filter(([, text]) => text === theirs)
    .map(([path]) => path);
  const bars = { sheet: barOf(page, ofSheet), contracts: barOf(page, ofContracts) };

  await expect(bars.sheet).toContainText(WORDS.ru.changed(ofSheet));
  await expect(bars.contracts).toContainText(WORDS.ru.contracts(ofContracts));
  await expect(allBars(page)).toHaveCount(2);
  const [sheetBox, contractsBox] = [
    await bars.sheet.boundingBox(),
    await bars.contracts.boundingBox(),
  ];

  expect(sheetBox?.y).toBeLessThan(contractsBox?.y ?? 0);

  return bars;
}

function dismissOf(bar: Locator): Locator {
  return bar.getByRole('button', { name: 'Закрыть', exact: true });
}

for (const theme of THEMES) {
  test(`both files were changed, 960 by 600, ${theme}: both bars are whole, the contracts one goes first`, async ({
    page,
  }) => {
    const bars = await bothOver(page, { language: 'ru', theme, ...ORDINARY });

    await shot(page, `two-${theme}`);
    await expectWhole(page, bars.sheet);
    await expectWhole(page, bars.contracts);
    await dismissOf(bars.contracts).click();
    await expect(bars.contracts).toHaveCount(0);
    await expect(bars.sheet).toHaveCount(1);
    await dismissOf(bars.sheet).click();

    await expect(allBars(page)).toHaveCount(0);
  });

  test(`the longest path, 960 by 600, ${theme}: the area scrolls and every cross is in reach`, async ({
    page,
  }) => {
    const bars = await bothOver(page, { language: 'ru', theme, ...LONGEST });

    await shot(page, `two-longest-${theme}`);
    const area = bars.sheet.locator('xpath=ancestor::*[contains(@class,"overflow-y-auto")][1]');
    const box = await area.boundingBox();

    expect(box?.height).toBeLessThanOrEqual(600 * AREA_SHARE + 1);
    await area.evaluate((element) => element.scrollTo(0, 0));
    await expectWhole(page, bars.sheet);
    await shot(page, `two-longest-top-${theme}`);
    await dismissOf(bars.sheet).click();
    await expect(bars.sheet).toHaveCount(0);
    await expectWhole(page, bars.contracts);
    await dismissOf(bars.contracts).click();

    await expect(allBars(page)).toHaveCount(0);
  });
}

async function editedOver(page: Page): Promise<Place> {
  const place = await start(page, { language: 'ru' });

  await lay(page, place, { [place.sheetPath]: FOREIGN });
  await nudge(page);

  return place;
}

test('another diagram is chosen at once: the bar stands over it and names the one left', async ({
  page,
}) => {
  const place = await editedOver(page);

  await schemaItem(page, 'Zulu').click();
  await expect(schemaItem(page, 'Zulu')).toHaveAttribute('data-active', 'true');
  const path = await onlyCopy(page, place, FOREIGN);

  await expect(barOf(page, path)).toContainText(WORDS.ru.changed(path));
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Zed' })).toBeVisible();
  await shot(page, 'over-next');
  await schemaItem(page, 'Xray').click();
  await expect(schemaItem(page, 'Xray')).toHaveAttribute('data-active', 'true');

  await expect(allBars(page)).toHaveCount(0);
});

test('the last diagram is deleted while its edit is being written: the bar stands with none open', async ({
  page,
}) => {
  const place = await start(page, { language: 'ru' });
  const remove = async (name: string) => {
    await schemaItem(page, name).getByRole('button', { name: 'Удалить схему' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };

  await remove('Zulu');
  await expect(byTestId(page, 'schema-item')).toHaveCount(1);
  await lay(page, place, { [place.sheetPath]: FOREIGN });
  await holdWrites(page);
  await nudge(page);
  await expectState(page, 'saving', 10_000);
  await remove('Xray');
  await releaseWrites(page);
  await expect(byTestId(page, 'schema-item')).toHaveCount(0);
  const path = await onlyCopy(page, place, FOREIGN);
  const bar = barOf(page, path);

  await expect(bar).toContainText(WORDS.ru.changed(path));
  await shot(page, 'no-diagram');
  await dismissOf(bar).click();

  await expect(allBars(page)).toHaveCount(0);
});

test('the window is closed at once: no question, the copy and the edit are on the disk', async ({
  page,
}) => {
  const place = await editedOver(page);

  await requestClose(page);
  await expect.poll(() => destroyed(page)).toBe(1);

  await onlyCopy(page, place, FOREIGN);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await storedX(page, place.sheetPath)).toBeGreaterThan(480);
});

test('left for the projects at once: no bar there, nor in the project entered again', async ({
  page,
}) => {
  const place = await editedOver(page);

  await byTestId(page, 'btn-back')
    .or(page.getByRole('button', { name: /К проектам/ }))
    .first()
    .click();
  await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toBeVisible();
  await onlyCopy(page, place, FOREIGN);
  await expect(allBars(page)).toHaveCount(0);
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(schemaItem(page, 'Xray')).toHaveCount(1);

  await expect(allBars(page)).toHaveCount(0);
  await expect(byTestId(page, 'schema-item')).toHaveCount(2);
});
