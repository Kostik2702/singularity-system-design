/// <reference lib="dom" />
// The built application with the diagram Xray open while another program changes its sheet. The words are typed from
// the accepted picture, not read from the app.
import { expect, type Locator, type Page } from '@playwright/test';
import type { Language } from '@/common/types/i18n/languages';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import { contractsView } from '@tests/e2e/contracts/support/rows';
import { diskFiles } from '@tests/e2e/platform/support';
import { sheet } from '@tests/e2e/save/foreign-support';
import { nudge } from '@tests/e2e/save/sheet-over-contracts/support';
import type { Place } from '@tests/e2e/save/sheet-over-contracts/support';
import { byTestId } from '@tests/e2e/save/support';

export const LANGUAGES = ['ru', 'en', 'uk'] as const;
export const THEMES = ['light', 'dark'] as const;

interface Words {
  add: string;
  path: string;
  toList: string;
  dismiss: string;
  /** What the language calls itself. */
  language: string;
  changed: (path: string) => string;
  repeated: (path: string) => string;
  contracts: (path: string) => string;
}

export const WORDS: Record<Language, Words> = {
  ru: {
    add: 'Добавить контракт',
    path: 'Путь',
    toList: 'К списку',
    dismiss: 'Закрыть',
    language: 'Русский',
    changed: (path) =>
      `Файл схемы «Xray» изменили вне приложения, пока она была открыта. Изменённый файл сохранён рядом как ${path}; записана схема из приложения.`,
    repeated: (path) =>
      `В файле схемы «Xray» одна и та же запись повторялась, приложение прочитало только последнюю. Прежний файл сохранён рядом как ${path}; записана схема из приложения.`,
    contracts: (path) =>
      `Файл контрактов изменили вне приложения, пока схема была открыта. Изменённый файл сохранён рядом как ${path}; записаны контракты из приложения.`,
  },
  en: {
    add: 'Add contract',
    path: 'Path',
    toList: 'Back to list',
    dismiss: 'Dismiss',
    language: 'English',
    changed: (path) =>
      `The file of diagram “Xray” was changed outside the app while the diagram was open. The changed file has been kept next to it as ${path}; the diagram from the app was saved.`,
    repeated: (path) =>
      `The file of diagram “Xray” had the same entry more than once, and the app read only the last one. The previous file has been kept next to it as ${path}; the diagram from the app was saved.`,
    contracts: (path) =>
      `The contracts file was changed outside the app while the diagram was open. The changed file has been kept next to it as ${path}; the contracts from the app were saved.`,
  },
  uk: {
    add: 'Додати контракт',
    path: 'Шлях',
    toList: 'До списку',
    dismiss: 'Закрити',
    language: 'Українська',
    changed: (path) =>
      `Файл схеми «Xray» змінили поза застосунком, поки вона була відкрита. Змінений файл збережено поруч як ${path}; записано схему із застосунку.`,
    repeated: (path) =>
      `У файлі схеми «Xray» один і той самий запис повторювався, застосунок прочитав лише останній. Попередній файл збережено поруч як ${path}; записано схему із застосунку.`,
    contracts: (path) =>
      `Файл контрактів змінили поза застосунком, поки схема була відкрита. Змінений файл збережено поруч як ${path}; записано контракти із застосунку.`,
  },
};

const OWN = sheet('sch_x', 'Xray', { node: 'Web App', contractCount: 1 });

/** Of another program: the first node is moved, one more is added, with CRLF. No BOM: the fake disk drops it. */
export const FOREIGN = JSON.stringify(
  JSON.parse(
    OWN.replace('"x":120', '"x":60')
      .replace(
        '"nodes":[',
        '"x-team":"theirs","nodes":[{"id":"n_f","type":"cache","name":"Foreign"},',
      )
      .replace('"layout":{"nodes":{', '"layout":{"nodes":{"n_f":{"x":120,"y":420},'),
  ),
  null,
  2,
).replaceAll('\n', '\r\n');

/** The first node is called twice; the app reads the last name. */
export const TWICE = OWN.replace('"name":"Web App"', '"name":"Lost","name":"Web App"');

export async function copiesIn(page: Page, { dir }: Place): Promise<[string, string][]> {
  return Object.entries(await diskFiles(page)).filter(
    ([path]) => path.startsWith(`${dir}/schemas/`) && path.endsWith('.bak.json'),
  );
}

/** The copies of the sheet, those of the contracts aside. */
export async function sheetCopies(page: Page, place: Place): Promise<[string, string][]> {
  return (await copiesIn(page, place)).filter(([path]) => !path.includes('.contracts.'));
}

/** The names of the nodes in the sheet on the disk. */
export async function nodesOnDisk(page: Page, { sheetPath }: Place): Promise<string[]> {
  const { nodes } = JSON.parse((await diskFiles(page))[sheetPath] ?? '{"nodes":[]}') as {
    nodes: { name: string }[];
  };

  return nodes.map(({ name }) => name);
}

/** The bars that stand and name the file at `path`. */
export function barOf(page: Page, path: string): Locator {
  return page.getByRole('status').filter({ hasText: path, visible: true });
}

/** Every bar about a copy that stands on the screen. */
export function allBars(page: Page): Locator {
  return page.getByRole('status').filter({ hasText: '.bak.json', visible: true });
}

/** One more contract of the edge: the count of them lies in the sheet, so both files are written. */
export async function addContract(page: Page, language: Language, path: string): Promise<void> {
  const words = WORDS[language];
  const view = contractsView(page);

  await view.getByRole('button', { name: words.add, exact: true }).first().click();
  await page.getByRole('textbox', { name: words.path, exact: true }).fill(path);
  await page.keyboard.press('Tab');
}

export async function toList(page: Page, language: Language): Promise<void> {
  await page.keyboard.press('Escape');
  await contractsView(page)
    .getByRole('button', { name: WORDS[language].toList, exact: true })
    .click();
}

export type View = 'diagram' | 'contracts';

export async function enterView(page: Page, view: View): Promise<void> {
  if (view === 'contracts') {
    await clickEdge(page, 'e_1');
    await enterContracts(page);
  }
}

export interface EditIn {
  view: View;
  language: Language;
  /** Tells one edit from another. */
  count: number;
}

export async function editIn(page: Page, { view, language, count }: EditIn): Promise<void> {
  if (view === 'diagram') {
    await nudge(page);

    return;
  }

  await addContract(page, language, `/new${String(count)}`);
  await toList(page, language);
}

/** The bar lies within the window and nothing of its text is cut. */
export async function expectWhole(page: Page, bar: Locator): Promise<void> {
  await expect(bar).toBeInViewport({ ratio: 1 });
  expect(
    await bar.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(0);
  await expect(bar.getByRole('button')).toBeInViewport({ ratio: 1 });
  expect(page.viewportSize()).not.toBeNull();
}

export async function chooseLanguage(page: Page, language: Language): Promise<void> {
  await byTestId(page, 'btn-settings').click();
  await byTestId(page, 'settings-language').click();
  await page.getByRole('option', { name: WORDS[language].language, exact: true }).click();
  await byTestId(page, 'settings-done').click();
  await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
}
