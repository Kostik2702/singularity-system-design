/// <reference lib="dom" />
// The contracts file had an entry written twice: the person sees the last one in silence, and after the first write a
// bar that names the reason and the copy, over the contracts and over the sheet. The texts are typed from the
// requirement, not read from the app. With SHOTS=<dir> the screens are saved for the eyes.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { buildAppFirst, diskFiles } from '@tests/e2e/platform/support';
import { byTestId, expectState } from '@tests/e2e/save/support';
import { enterContracts, selectEdge } from '@tests/e2e/contracts/support/world';
import { contractsView } from '@tests/e2e/contracts/support/rows';
import {
  LANGUAGES,
  PLACE,
  THEMES,
  contracts,
  copiesOf,
  openDiagram,
  shot,
  sourceOnDisk,
  type Language,
  type Look,
} from './world';

interface Texts {
  add: string;
  path: string;
  dismiss: string;
  toList: string;
  /** What the language calls itself. */
  name: string;
  bar: (path: string) => string;
}

const TEXTS: Record<Language, Texts> = {
  ru: {
    add: 'Добавить контракт',
    path: 'Путь',
    dismiss: 'Закрыть',
    toList: 'К списку',
    name: 'Русский',
    bar: (path) =>
      `В файле контрактов одна и та же запись повторялась, приложение прочитало только последнюю. Прежний файл сохранён рядом как ${path}; записаны контракты из приложения.`,
  },
  en: {
    add: 'Add contract',
    path: 'Path',
    dismiss: 'Dismiss',
    toList: 'Back to list',
    name: 'English',
    bar: (path) =>
      `The contracts file had the same entry more than once, and the app read only the last one. The previous file has been kept next to it as ${path}; the contracts from the app were saved.`,
  },
  uk: {
    add: 'Додати контракт',
    path: 'Шлях',
    dismiss: 'Закрити',
    toList: 'До списку',
    name: 'Українська',
    bar: (path) =>
      `У файлі контрактів один і той самий запис повторювався, застосунок прочитав лише останній. Попередній файл збережено поруч як ${path}; записано контракти із застосунку.`,
  },
};

/** The reversal writes the contracts only when it changes them: this one says who is responsible. */
const TWICE = contracts('/read')
  .replace('"e_1":', '"e_1":[{"id":"lost","form":"http","method":"GET","path":"/lost"}],"e_1":')
  .replace('"path":"/read"', '"path":"/read","responsibility":{"from":"Web team"}');

const app = buildAppFirst();

function open(page: Page, look: Look): Promise<void> {
  return openDiagram(page, { built: app.built, look, text: TWICE });
}

/** The only copy, and the bar that names it: one, whole on the screen, with no red one beside it. */
async function expectBar(page: Page, { language, width }: Look): Promise<Locator> {
  await expectState(page, 'saved', 15_000);
  const copies = await copiesOf(page);
  const [path = 'no copy'] = copies.map(([name]) => name);
  const bar = page.getByRole('status').filter({ hasText: path });

  expect(copies.map(([, text]) => text)).toEqual([TWICE]);
  await expect(bar).toHaveCount(1);
  await expect(bar).toContainText(TEXTS[language].bar(path));
  await expect(page.getByRole('alert').filter({ visible: true })).toHaveCount(0);
  const box = await bar.boundingBox();
  const hidden = await bar.evaluate((element) => element.scrollWidth - element.clientWidth);

  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? width) + (box?.width ?? width)).toBeLessThanOrEqual(width);
  expect(hidden).toBeLessThanOrEqual(0);

  return bar;
}

async function editInView(page: Page, language: Language): Promise<void> {
  const { add, path, toList } = TEXTS[language];

  await contractsView(page).getByRole('button', { name: add, exact: true }).first().click();
  await page.getByRole('textbox', { name: path, exact: true }).fill('/mine');
  await expectState(page, 'saved', 15_000);
  await page.keyboard.press('Escape');
  await contractsView(page).getByRole('button', { name: toList, exact: true }).click();
}

async function chooseLanguage(page: Page, name: string): Promise<void> {
  await byTestId(page, 'btn-settings').click();
  await byTestId(page, 'settings-language').click();
  await page.getByRole('option', { name, exact: true }).click();
  await byTestId(page, 'settings-done').click();
  await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
}

const SIZES = [
  { width: 1280, height: 800 },
  { width: 960, height: 600 },
];

for (const language of LANGUAGES) {
  for (const theme of THEMES) {
    for (const size of SIZES) {
      const look: Look = { language, theme, ...size };
      const name = `${language}-${theme}-${size.width}`;

      test(`over the contracts, the bar says an entry was written twice: ${name}`, async ({
        page,
      }) => {
        await open(page, look);
        await selectEdge(page, 'Web', 'Ledger');
        await enterContracts(page);
        await expect(contractsView(page)).toContainText('/read');
        await expect(contractsView(page)).not.toContainText('/lost');
        expect({ file: (await diskFiles(page))[PLACE], copies: await copiesOf(page) }).toEqual({
          file: TWICE,
          copies: [],
        });
        await editInView(page, language);
        const bar = await expectBar(page, look);

        await shot(page, `list-${name}`);
        await bar.getByRole('button', { name: TEXTS[language].dismiss, exact: true }).click();
        await expect(bar).toHaveCount(0);
      });

      test(`over the sheet, an edge is turned round with no entry: ${name}`, async ({ page }) => {
        await open(page, look);
        await selectEdge(page, 'Web', 'Ledger');
        await byTestId(page, 'inspector-reverse').click();
        await expect.poll(() => sourceOnDisk(page), { timeout: 15_000 }).toBe('n_2');
        await expectBar(page, look);
        await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Ledger' })).toBeVisible();

        await shot(page, `sheet-${name}`);
      });
    }
  }

  test(`the bar that stands speaks the language chosen after it: from ${language}`, async ({
    page,
  }) => {
    const look: Look = { language, theme: 'light', width: 1280 };
    const next = LANGUAGES[(LANGUAGES.indexOf(language) + 1) % LANGUAGES.length] ?? 'en';

    await open(page, look);
    await selectEdge(page, 'Web', 'Ledger');
    await enterContracts(page);
    await editInView(page, language);
    await expectBar(page, look);
    await chooseLanguage(page, TEXTS[next].name);

    await expectBar(page, { ...look, language: next });
  });
}
