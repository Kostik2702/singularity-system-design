/// <reference lib="dom" />
// What the person sees when the folder of the open project holds another project. Built application with a fake Tauri,
// so the folder can be taken away and the window closed. The texts are typed by hand.
import { expect, test, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import {
  diskFiles,
  expectFakeComplete,
  requestClose,
  buildAppFirst,
} from '@tests/e2e/platform/support';
import type { Language } from '@/common/types/i18n/languages';
import type { FileTexts } from '@/storage/testing/file-texts';
import { alertOf } from '@tests/e2e/shared/locators';
import { DIR, folder, MANIFEST, NEW, OLD, openOld, swap, destroyed } from './foreign-support';
import { answerPicker } from './foreign-picker';
import { expectState, schemaItem, byTestId } from './support';

const TEXTS: Record<Language, Record<string, string>> = {
  ru: {
    reason: `В этой папке теперь другой проект, поэтому приложение ничего в неё не записало. Несохранённые правки, если они есть, остались только в этом окне. Чтобы сохранить их, переименуйте новую папку, верните на её место прежнюю и нажмите «Сохранить». Чтобы работать с новым проектом, вернитесь к списку проектов и откройте его. Файл: ${MANIFEST}`,
    failed: 'Не удалось сохранить схему. Правки остались несохранёнными.',
    discard: 'Не сохранять',
    exportFailed: 'Не удалось выполнить экспорт.',
    startOver: 'Начать заново',
    toSchema: 'К схеме',
    whole: 'Весь проект',
    current: 'Текущая схема',
  },
  en: {
    reason: `This folder now holds a different project, so the app wrote nothing to it. Any unsaved changes exist only in this window. To save them, rename the new folder, put the original one back in its place and press Save. To work with the new project, go back to the project list and open it. File: ${MANIFEST}`,
    failed: 'Could not save the diagram. The changes are still unsaved.',
    discard: "Don't save",
    exportFailed: 'Export failed.',
    startOver: 'Start over',
    toSchema: 'Back to diagram',
    whole: 'Whole project',
    current: 'Current diagram',
  },
  uk: {
    reason: `У цій папці тепер інший проєкт, тому застосунок нічого до неї не записав. Незбережені зміни, якщо вони є, залишилися лише в цьому вікні. Щоб зберегти їх, перейменуйте нову папку, поверніть на її місце попередню й натисніть «Зберегти». Щоб працювати з новим проєктом, поверніться до списку проєктів і відкрийте його. Файл: ${MANIFEST}`,
    failed: 'Не вдалося зберегти схему. Зміни залишилися незбереженими.',
    discard: 'Не зберігати',
    exportFailed: 'Не вдалося виконати експорт.',
    startOver: 'Почати заново',
    toSchema: 'До схеми',
    whole: 'Увесь проєкт',
    current: 'Поточна схема',
  },
};
const LANGUAGES = ['ru', 'en', 'uk'] as const;
const OUT = '/home/user/out';
/** The advice of the other errors and the inner code: none of it may be told about a living file. */
const WRONG =
  /project_mismatch|Восстановите|удалите|доступна для записи|Restore|delete|writable|Відновіть|видаліть|доступна для запису/i;

test.use({ colorScheme: 'light' });

buildAppFirst();

async function moveNode(page: Page, name = 'Web App'): Promise<void> {
  await byTestId(page, 'canvas-node').filter({ hasText: name }).click();
  await page.keyboard.press('ArrowRight');
}

/** The red strip says the reason in the words of the owner and nothing of the usual advice. */
async function told(page: Page, language: Language): Promise<void> {
  const strip = alertOf(page).filter({ hasText: TEXTS[language].reason! });

  await expect(strip.first()).toBeVisible({ timeout: 10_000 });

  for (const text of await alertOf(page).allInnerTexts()) {
    expect(text).not.toMatch(WRONG);
  }
}

const ACTIONS: Record<string, (page: Page) => Promise<void>> = {
  async 'moves a node and waits for autosave'(page) {
    await moveNode(page);
    await expectState(page, 'error', 10_000);
  },
  async 'creates a schema'(page) {
    await byTestId(page, 'create-schema').click();
    await page.getByRole('textbox', { name: 'Название схемы' }).fill('Whisky');
    await page.keyboard.press('Enter');
  },
  async 'renames a schema'(page) {
    await schemaItem(page, 'Zulu').hover();
    await schemaItem(page, 'Zulu')
      .getByRole('button', { name: 'Переименовать', exact: true })
      .click();
    await page.getByRole('textbox', { name: 'Название схемы' }).fill('Zero');
    await page.keyboard.press('Enter');
  },
  async 'deletes a schema'(page) {
    await schemaItem(page, 'Zulu').hover();
    await schemaItem(page, 'Zulu').getByRole('button', { name: 'Удалить схему' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
  },
  async 'opens Z by a click in the list'(page) {
    await schemaItem(page, 'Zulu').click();
  },
};

for (const [language, action] of [
  ...Object.keys(ACTIONS).map((key) => ['ru', key] as const),
  ['en', 'moves a node and waits for autosave'] as const,
  ['uk', 'moves a node and waits for autosave'] as const,
]) {
  test(`${language}: the user ${action}, the bar names another project`, async ({ page }) => {
    await openOld(page, { language });
    await swap(page, NEW);
    await ACTIONS[action]!(page);
    await told(page, language);
    expect(await folder(page)).toEqual(NEW);

    // A refused rename leaves the field open with what was typed; the name behind it is the former one
    if (action === 'renames a schema') {
      const field = byTestId(page, 'schema-name-editor').getByRole('textbox');

      await expect(field).toBeFocused();
      await page.keyboard.press('Escape');
    }

    await expect(schemaItem(page, 'Xray')).toHaveCount(1);
    await expect(schemaItem(page, 'Zulu')).toHaveCount(1);
    await expect(byTestId(page, 'schema-item')).toHaveCount(2);
    await expectFakeComplete(page);
  });
}

async function chooseOwnFolder(page: Page): Promise<void> {
  await expect(byTestId(page, 'export-foreign-warning')).toBeVisible();
  await expect(byTestId(page, 'export-folder')).toBeEmpty();
  await expect(byTestId(page, 'export-run')).toBeDisabled();
  await byTestId(page, 'export-choose-folder').click();
  await expect(byTestId(page, 'export-folder')).toHaveText(OUT);
  await expect(byTestId(page, 'export-foreign-warning')).toHaveCount(0);
}

interface ExportRun {
  language: Language;
  scope: 'whole' | 'current';
}

async function runExport(page: Page, { language, scope }: ExportRun): Promise<void> {
  await byTestId(page, 'btn-export').first().click();
  await expect(byTestId(page, 'export-folder')).toHaveText(OUT);
  await byTestId(page, 'export-scope').getByText(TEXTS[language][scope]!, { exact: true }).click();
  await byTestId(page, 'export-format-markdown').click();
  await byTestId(page, 'export-run').click();
}

async function addedDocs(page: Page, before: FileTexts): Promise<string[]> {
  return Object.keys(await diskFiles(page)).filter(
    (key) => !(key in before) && key.endsWith('.md'),
  );
}

async function expectWholeRefused(
  page: Page,
  { language, before }: { language: Language; before: FileTexts },
) {
  await expect(byTestId(page, 'export-error')).toContainText(
    `${TEXTS[language].exportFailed} ${TEXTS[language].reason}`,
    { timeout: 30_000 },
  );
  expect((await byTestId(page, 'export-error').innerText()).match(WRONG)).toBeNull();
  expect(await folder(page)).toEqual(NEW);
  expect(await addedDocs(page, before)).toEqual([]);
}

async function expectOpenExported(page: Page, before: FileTexts): Promise<void> {
  await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 30_000 });
  await expect(byTestId(page, 'export-error')).toHaveCount(0);
  const [file, ...rest] = await addedDocs(page, before);

  expect(rest).toEqual([]);
  expect((await diskFiles(page))[file!]).toContain('/mine');
  expect(file!.startsWith(`${OUT}/`)).toBe(true);
  // The other project has exactly what it had: nothing changed and nothing added
  expect(await folder(page)).toEqual(NEW);
}

for (const language of LANGUAGES) {
  test(`${language}: the question on leaving, "Don't save", the new project lives its own life`, async ({
    page,
  }) => {
    await openOld(page, { language });
    await swap(page, NEW);
    await moveNode(page);
    await byTestId(page, 'btn-back').click();
    const dialog = page.getByRole('dialog');

    await expect(dialog.getByRole('alert')).toHaveText(
      `${TEXTS[language].failed} ${TEXTS[language].reason}`,
    );
    await expect(byTestId(page, 'leave-discard')).toHaveText(TEXTS[language].discard!);
    await byTestId(page, 'leave-discard').click();
    const row = byTestId(page, 'project-row').filter({ hasText: 'Chat' });

    await expect(row).toHaveCount(1);
    await page.clock.install();
    await page.clock.runFor(3000);
    expect(await folder(page)).toEqual(NEW);

    await row.click();
    await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Yard' })).toBeVisible();
    await expect(byTestId(page, 'schema-item')).toHaveCount(1);
    await expect(schemaItem(page, 'Yoke')).toHaveCount(1);
    await moveNode(page, 'Yard');
    await page.clock.runFor(3000);
    const openForeign = async () => {
      const files = await folder(page);
      const doc = JSON.parse(files[`${DIR}/schemas/x.json`]!) as {
        id: string;
        layout: { nodes: { n_1: { x: number } } };
      };

      return { id: doc.id, moved: doc.layout.nodes.n_1.x > 120 };
    };

    await expect.poll(openForeign).toEqual({ id: 'sch_y', moved: true });
    await expectState(page, 'saved');
    const files = await folder(page);

    expect(Object.keys(files).sort()).toEqual(Object.keys(NEW).sort());
    expect(JSON.parse(files[MANIFEST]!)).toMatchObject({
      id: 'prj_new',
      schemas: [{ id: 'sch_y' }],
    });
    await expectFakeComplete(page);
  });

  test(`${language}: the question when the window is closing`, async ({ page }) => {
    await openOld(page, { language });
    await swap(page, NEW);
    await moveNode(page);
    await requestClose(page);
    await expect(byTestId(page, 'close-guard-dialog')).toBeVisible();
    const alert = page.getByRole('dialog').getByRole('alert');

    await expect(alert).toHaveText(`${TEXTS[language].failed} ${TEXTS[language].reason}`);
    expect(await destroyed(page)).toBe(0);
    await byTestId(page, 'close-guard-discard').click();
    await expect.poll(() => destroyed(page)).toBe(1);
    expect(await folder(page)).toEqual(NEW);
    await expectFakeComplete(page);
  });

  test(`${language}: "Start over" names the reason`, async ({ page }) => {
    await openOld(page, { language });
    await swap(page, NEW);
    await clickEdge(page, 'e_1');
    await enterContracts(page);
    await expect(byTestId(page, 'contracts-block-text')).toBeVisible();
    const view = byTestId(page, 'contracts-view');

    await expect(view).not.toContainText(TEXTS[language].reason!);
    await view.getByRole('button', { name: TEXTS[language].startOver!, exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: TEXTS[language].startOver!, exact: true })
      .click();
    await expect(view).toContainText(TEXTS[language].reason!);
    await expect(byTestId(page, 'contracts-block-text')).toBeVisible();
    await expect(view).not.toContainText('project_mismatch');
    expect(await folder(page)).toEqual(NEW);
    await view
      .getByRole('button', { name: TEXTS[language].toSchema!, exact: true })
      .first()
      .click();
    await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Web App' })).toBeVisible();
    await expectFakeComplete(page);
  });

  test(`${language}: exporting the whole project is refused with a reason, the open schema exports`, async ({
    page,
  }) => {
    await openOld(page, { language });
    // The contracts of X are in the window: its Markdown needs nothing from the folder
    await clickEdge(page, 'e_1');
    await enterContracts(page);
    await expect(byTestId(page, 'contracts-view')).toContainText('/mine');
    await swap(page, NEW);
    const before = await diskFiles(page);

    // The folder inside the other project is not offered; the person names one of their own
    await answerPicker(page, OUT);
    await byTestId(page, 'btn-export').first().click();
    await chooseOwnFolder(page);
    await byTestId(page, 'export-cancel').click();
    await runExport(page, { language, scope: 'whole' });
    await expectWholeRefused(page, { language, before });
    await byTestId(page, 'export-cancel').click();
    await runExport(page, { language, scope: 'current' });
    await expectOpenExported(page, before);
    await expectFakeComplete(page);
  });

  test(`${language}: autosave off: "Save" in the question, the reason on the sheet, the folder is put back`, async ({
    page,
  }) => {
    await openOld(page, { language, isAutosaveOn: false });
    const was = await swap(page, NEW);

    await moveNode(page);
    await expectState(page, 'dirty');
    await byTestId(page, 'btn-back').click();
    await expect(byTestId(page, 'leave-discard')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
    await byTestId(page, 'leave-save').click();
    await expectState(page, 'error');
    await told(page, language);
    expect(await folder(page)).toEqual(NEW);

    await swap(page, was);
    await byTestId(page, 'btn-save').click();
    await expectState(page, 'saved');
    await expect(alertOf(page).filter({ hasText: TEXTS[language].reason! })).toHaveCount(0);
    const files = await folder(page);

    expect(Object.keys(files).sort()).toEqual(Object.keys(OLD).sort());
    expect(JSON.parse(files[MANIFEST]!)).toMatchObject({ id: 'prj_old' });
    const doc = JSON.parse(files[`${DIR}/schemas/x.json`]!) as {
      id: string;
      layout: { nodes: { n_1: { x: number } } };
    };

    expect(doc.id).toBe('sch_x');
    expect(doc.layout.nodes.n_1.x).toBeGreaterThan(120);
    await expectFakeComplete(page);
  });
}
