/// <reference lib="dom" />
// Another program changes the contracts file while its view is open: what the person sees. The texts are typed from the
// requirement, not read from the app. With SHOTS=<dir> the screens are saved for the eyes.
import { expect, test, type Page } from '@playwright/test';
import { buildAppFirst, diskFiles, putOnDisk } from '@tests/e2e/platform/support';
import { byTestId, expectState } from '@tests/e2e/save/support';
import {
  LANGUAGES,
  PLACE,
  THEMES,
  contracts,
  copiesOf,
  openDiagram,
  shot,
  type Language,
  type Look,
} from './repeated-key/world';
import { enterContracts, selectEdge } from './support/world';
import { contractsView } from './support/rows';

const NEWER = '{"formatVersion":2,"schemaId":"sch_b","edges":{}}';

const TEXTS = {
  ru: {
    add: 'Добавить контракт',
    path: 'Путь',
    save: 'Сохранить',
    dismiss: 'Закрыть',
    back: 'К проектам',
    changed: [
      'Файл контрактов изменили вне приложения, пока схема была открыта. Изменённый файл сохранён рядом как ',
      '; записаны контракты из приложения.',
    ],
    tooNew: `Файл создан более новой версией приложения. Обновите приложение. Путь: ${PLACE}`,
  },
  en: {
    add: 'Add contract',
    path: 'Path',
    save: 'Save',
    dismiss: 'Dismiss',
    back: 'Projects',
    changed: [
      'The contracts file was changed outside the app while the diagram was open. The changed file has been kept next to it as ',
      '; the contracts from the app were saved.',
    ],
    tooNew: `The file was created by a newer version of the app. Update the app. Path: ${PLACE}`,
  },
  uk: {
    add: 'Додати контракт',
    path: 'Шлях',
    save: 'Зберегти',
    dismiss: 'Закрити',
    back: 'До проєктів',
    changed: [
      'Файл контрактів змінили поза застосунком, поки схема була відкрита. Змінений файл збережено поруч як ',
      '; записано контракти із застосунку.',
    ],
    tooNew: `Файл створено новішою версією застосунку. Оновіть застосунок. Шлях: ${PLACE}`,
  },
} as const;

const app = buildAppFirst();

/** The contracts of the edge are read and shown. */
async function openContracts(page: Page, look: Look): Promise<void> {
  await openDiagram(page, { built: app.built, look, text: contracts('/read') });
  await selectEdge(page, 'Web', 'Ledger');
  await enterContracts(page);
  await expect(contractsView(page)).toContainText('/read');
}

async function addContract(page: Page, language: Language): Promise<void> {
  const { add, path } = TEXTS[language];

  await contractsView(page).getByRole('button', { name: add, exact: true }).first().click();
  await page.getByRole('textbox', { name: path, exact: true }).fill('/mine');
}

for (const language of LANGUAGES) {
  for (const theme of THEMES) {
    for (const width of [1280, 960]) {
      const look = `${language} ${theme} ${width}`;

      test(`the yellow bar names the copy of the changed file: ${look}`, async ({ page }) => {
        const [before, after] = TEXTS[language].changed;

        await openContracts(page, { language, theme, width });
        await putOnDisk(page, PLACE, contracts('/theirs'));
        await addContract(page, language);
        await expectState(page, 'saved', 15_000);
        const copies = await copiesOf(page);
        const [path = 'no copy'] = copies.map(([name]) => name);
        const bar = page.getByRole('status').filter({ hasText: path });

        expect(copies.map(([, text]) => text)).toEqual([contracts('/theirs')]);
        await expect(bar).toHaveCount(1);
        await expect(bar).toContainText(`${before}${path}${after}`);
        await expect(page.getByRole('alert').filter({ visible: true })).toHaveCount(0);
        const box = await bar.boundingBox();

        expect(box === null ? -1 : box.x).toBeGreaterThanOrEqual(0);
        expect(box === null ? width + 1 : box.x + box.width).toBeLessThanOrEqual(width);
        await shot(page, `changed-${language}-${theme}-${width}`);
        await bar.getByRole('button', { name: TEXTS[language].dismiss, exact: true }).click();
        await expect(bar).toHaveCount(0);
        expect(await copiesOf(page)).toEqual(copies);
      });
    }
  }

  test(`a newer version is not written over, the red bar says why: ${language}`, async ({
    page,
  }) => {
    await openContracts(page, { language, theme: 'light', width: 1280 });
    await putOnDisk(page, PLACE, NEWER);
    await addContract(page, language);
    const alert = page.getByRole('alert').filter({ hasText: TEXTS[language].tooNew });

    await expect(alert).toBeVisible({ timeout: 15_000 });
    await shot(page, `too-new-${language}`);
    const files = await diskFiles(page);

    expect(files[PLACE]).toBe(NEWER);
    expect(await copiesOf(page)).toEqual([]);
    await putOnDisk(page, PLACE, contracts('/read'));
    await page.keyboard.press('ControlOrMeta+s');
    await expectState(page, 'saved', 15_000);
    await expect(alert).toHaveCount(0);
    expect((await diskFiles(page))[PLACE]).toContain('/mine');
    expect(await copiesOf(page)).toEqual([]);
  });
}

test('the project is closed right after the edit: the copy is there, the list has no bar', async ({
  page,
}) => {
  await openContracts(page, { language: 'en', theme: 'light', width: 1280 });
  await putOnDisk(page, PLACE, contracts('/theirs'));
  await addContract(page, 'en');
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').filter({ hasText: 'Shop' })).toBeVisible();

  expect((await copiesOf(page)).map(([, text]) => text)).toEqual([contracts('/theirs')]);
  expect((await diskFiles(page))[PLACE]).toContain('/mine');
  await expect(page.getByText('.bak.json')).toHaveCount(0);
});
