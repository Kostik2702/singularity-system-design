/// <reference lib="dom" />
// See docs/code/testing.md, "tests/e2e/export: folder of another project".
import { expect, test, type Locator, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import { diskFiles, expectFakeComplete } from '@tests/e2e/platform/support';
import {
  holdNextRead,
  installProbe,
  onDisk,
  readProbe,
  releaseRead,
  answerPicker,
} from '@tests/e2e/save/foreign-picker';
import {
  buildOnce,
  DIR,
  MANIFEST,
  NEW,
  OLD,
  openOld,
  ROOT,
  SETTINGS_FILE,
  swap,
} from '@tests/e2e/save/foreign-support';
import { byTestId } from '@tests/e2e/save/support';
import type { Language } from '@/common/types/i18n/languages';
import type { FileTexts } from '@/storage/testing/file-texts';

const WARNING: Record<Language, string> = {
  ru: 'В папке проекта теперь другой проект. Выберите другую папку для экспорта.',
  uk: 'У теці проєкту тепер інший проєкт. Виберіть іншу теку для експорту.',
  en: 'The project folder now holds a different project. Choose another folder for the export.',
};
const OUT = '/home/user/out';
const EXPORT = `${DIR}/export`;

function theirs(names: string[]): FileTexts {
  return Object.fromEntries(names.map((name) => [`${EXPORT}/${name}`, `theirs ${name}`]));
}

test.use({ colorScheme: 'light' });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  await buildOnce();
});

test.afterEach(async ({ page }) => expectFakeComplete(page));

async function start(
  page: Page,
  language: Language = 'ru',
  settings: Record<string, unknown> = {},
) {
  await openOld(page, { language, isAutosaveOn: true, settings });
  await installProbe(page, MANIFEST);
}

function openExport(page: Page) {
  return byTestId(page, 'btn-export').first().click();
}

async function closeExport(page: Page) {
  await byTestId(page, 'export-cancel').click();
  await expect(byTestId(page, 'export-panel')).toHaveCount(0);
}

/** Gives the window the time to have the answer of its own check; asserts nothing, the oracle of each test does. */
async function checked(page: Page, reads: number) {
  const giveUpAt = Date.now() + 1_000;

  while (Date.now() < giveUpAt) {
    const probe = await readProbe(page);

    if (probe.reads >= reads) {
      break;
    }

    await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
  }

  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

async function withheld(page: Page, language: Language = 'ru') {
  await expect(byTestId(page, 'export-foreign-warning')).toHaveText(WARNING[language]);
  await expect(byTestId(page, 'export-folder')).toHaveText('');
  await expect(byTestId(page, 'export-run')).toBeDisabled();
}

async function offered(page: Page, folder: string) {
  await expect(byTestId(page, 'export-folder')).toHaveText(folder);
  await expect(byTestId(page, 'export-foreign-warning')).toHaveCount(0);
  await expect(byTestId(page, 'export-run')).toBeEnabled();
}

/** The files of the disk but for the settings, where the chosen folder is remembered. */
async function disk(page: Page): Promise<FileTexts> {
  const all = await diskFiles(page);

  delete all[SETTINGS_FILE];

  return all;
}

function added(after: FileTexts, before: FileTexts) {
  return Object.keys(after).filter((key) => !(key in before));
}

for (const language of ['ru', 'uk', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${language} ${theme}: the project is swapped before the dialog opens`, async ({
      page,
    }) => {
      await start(page, language, { theme });
      await swap(page, NEW);
      const before = await diskFiles(page);

      await openExport(page);
      await withheld(page, language);
      await expect(byTestId(page, 'export-choose-folder')).toBeEnabled();
      await expect(byTestId(page, 'export-cancel')).toBeEnabled();
      await expect(byTestId(page, 'export-choose-folder')).toHaveAccessibleDescription(
        WARNING[language],
      );
      const html = page.locator('html');

      if (theme === 'light') {
        await expect(html).toHaveAttribute('data-theme', 'light');
      } else {
        await expect(html).not.toHaveAttribute('data-theme', 'light');
      }

      expect(await diskFiles(page)).toEqual(before);
    });
  }
}

const EXPORT_CASES = [
  { format: 'markdown', isWholeProject: false, isSeeded: true, how: 'the button with the mouse' },
  { format: 'png', isWholeProject: false, isSeeded: false, how: 'the button with Space' },
  { format: 'svg', isWholeProject: false, isSeeded: false, how: 'the button with a held Enter' },
  { format: 'markdown', isWholeProject: true, isSeeded: false, how: 'Enter' },
] as const;

async function pressRun(page: Page, how: string, outcome: Locator): Promise<void> {
  const run = byTestId(page, 'export-run');

  if (how === 'the button with the mouse') {
    await run.click();

    return;
  }

  await run.focus();

  if (how === 'the button with Space') {
    await page.keyboard.press('Space');
  } else if (how === 'Enter') {
    await page.keyboard.press('Enter');
  } else {
    await page.keyboard.down('Enter');
    await expect(outcome).toBeVisible({ timeout: 20_000 });
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
  }
}

async function expectNothingWritten(
  page: Page,
  { before, isSeeded }: { before: FileTexts; isSeeded: boolean },
): Promise<void> {
  expect(await diskFiles(page)).toEqual(before);
  expect(await onDisk(page, EXPORT)).toBe(isSeeded);
}

for (const row of EXPORT_CASES) {
  test(`${row.format}${row.isWholeProject ? ', whole project' : ''}: the project is swapped under the open dialog, then ${row.how} is pressed`, async ({
    page,
  }) => {
    await start(page);

    if (row.isSeeded) {
      // In the view "Contracts", which holds those of X: its Markdown needs nothing from the folder
      await clickEdge(page, 'e_1');
      await enterContracts(page);
      await expect(byTestId(page, 'contracts-view')).toContainText('/mine');
    }

    await openExport(page);
    await offered(page, EXPORT);
    await checked(page, 1);
    await byTestId(page, `export-format-${row.format}`).click();

    if (row.isWholeProject) {
      await byTestId(page, 'export-scope').getByText('Весь проект', { exact: true }).click();
    }

    const outcome = byTestId(page, 'export-foreign-warning').or(byTestId(page, 'export-result'));

    const strangers = row.isSeeded ? theirs(['x.md', 'x.png', 'x.svg']) : {};

    await swap(page, { ...NEW, ...strangers });
    const before = await diskFiles(page);

    await pressRun(page, row.how, outcome);

    await expect(outcome.or(byTestId(page, 'export-error'))).toBeVisible({ timeout: 20_000 });
    await expectNothingWritten(page, { before, isSeeded: row.isSeeded });
    await withheld(page);
    await expect(byTestId(page, 'export-choose-folder')).toBeFocused();
    await expect(byTestId(page, 'export-error')).toHaveCount(0);
    await expect(byTestId(page, 'export-result')).toHaveCount(0);
    expect((await readProbe(page)).picks).toBe(0);
    await expectNothingWritten(page, { before, isSeeded: row.isSeeded });
    expect((await readProbe(page)).writes.filter((write) => write.startsWith(DIR))).toEqual([]);
  });
}

for (const pick of [OUT, `${DIR}/docs`]) {
  test(`${pick} is chosen in answer to the warning`, async ({ page }) => {
    await start(page);
    await swap(page, NEW);
    await openExport(page);
    await withheld(page);
    await byTestId(page, 'export-format-svg').click();
    const before = await disk(page);

    await answerPicker(page, pick);
    await byTestId(page, 'export-choose-folder').click();
    await offered(page, pick);
    await closeExport(page);
    await openExport(page);
    await offered(page, pick);
    await checked(page, 2);
    await offered(page, pick);
    await byTestId(page, 'export-run').click();
    await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 30_000 });
    await expect(byTestId(page, 'export-foreign-warning')).toHaveCount(0);
    const after = await disk(page);

    expect(added(after, before)).toEqual([`${pick}/x.svg`]);
    expect(after).toMatchObject(before);
    const settings = JSON.parse((await diskFiles(page))[SETTINGS_FILE]!) as {
      exportFolders: Record<string, string>;
    };

    expect(settings.exportFolders[DIR]).toBe(pick);
  });
}

const REMEMBERED_FOLDERS = [
  { folder: OUT, warns: false },
  { folder: `${DIR}-export`, warns: false },
  { folder: ROOT, warns: false },
  { folder: DIR, warns: true },
  { folder: `${DIR}/docs`, warns: true },
  { folder: `${ROOT}/CHAT/docs`, warns: true },
];

for (const { folder, warns } of REMEMBERED_FOLDERS) {
  test(`with ${folder} remembered, warning: ${warns ? 'shown' : 'none'}`, async ({ page }) => {
    await start(page, 'ru', { exportFolders: { [DIR]: folder } });
    await swap(page, NEW);
    const before = await disk(page);

    await openExport(page);
    await checked(page, 1);

    if (warns) {
      await withheld(page);
      expect(await disk(page)).toEqual(before);

      return;
    }

    await offered(page, folder);
    // SVG: it needs no contracts file from the folder
    await byTestId(page, 'export-format-svg').click();
    await byTestId(page, 'export-run').click();
    await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 30_000 });
    await expect(byTestId(page, 'export-foreign-warning')).toHaveCount(0);
    const after = await disk(page);

    expect(added(after, before)).toEqual([`${folder}/x.svg`]);
    expect(after).toMatchObject(before);
  });
}

// The base 623fedb reads project.json 0 times in one opening and one export (counted by this very test there)
const STATES: Record<string, string | null | undefined> = {
  original: undefined,
  deleted: null,
  unparsable: '{',
  'from a newer version': JSON.stringify({ ...JSON.parse(OLD[MANIFEST]!), formatVersion: 99 }),
};

for (const [state, text] of Object.entries(STATES)) {
  test(`with project.json ${state} the dialog and the export stay as before`, async ({
    page,
  }, info) => {
    await start(page);
    // The bytes of the export of the untouched project, to compare with
    await openExport(page);
    await answerPicker(page, null);
    await byTestId(page, 'export-run').click();
    await expect(byTestId(page, 'export-result')).toBeVisible();
    const own = (await diskFiles(page))[`${EXPORT}/x.md`]!;

    expect(own).toContain('Web App');
    await closeExport(page);

    await page.evaluate(
      async ([path, value]) => {
        const testWindow = window as unknown as {
          __TAURI_INTERNALS__: { invoke(command: string, args: unknown): Promise<unknown> };
          __FAKE_TAURI__: { put(path: string, text: string): void };
        };

        await testWindow.__TAURI_INTERNALS__.invoke('remove_entry', {
          path: `${path!.slice(0, -13)}/export`,
        });

        if (value === null) {
          await testWindow.__TAURI_INTERNALS__.invoke('remove_entry', { path });
        } else if (value !== undefined) {
          testWindow.__FAKE_TAURI__.put(path!, value);
        }
      },
      [MANIFEST, text] as const,
    );

    const was = (await readProbe(page)).reads;

    await openExport(page);
    await offered(page, EXPORT);
    await byTestId(page, 'export-run').click();
    await expect(byTestId(page, 'export-result')).toBeVisible();
    await checked(page, was);
    await offered(page, EXPORT);
    expect((await diskFiles(page))[`${EXPORT}/x.md`]).toBe(own);
    const reads = (await readProbe(page)).reads - was;

    info.annotations.push({ type: 'reads', description: String(reads) });
    expect(reads).toBeLessThanOrEqual(2);
  });
}

test('an answer of the previous opening that arrives after a new one has no effect', async ({
  page,
}) => {
  await start(page);
  const was = await swap(page, NEW);

  await holdNextRead(page);
  await openExport(page);
  await checked(page, 1);
  // Control: the held read is the window's own check and nothing is warned before its answer
  const first = await readProbe(page);

  expect(first.reads === 0 || first.held).toBe(true);
  await offered(page, EXPORT);
  await closeExport(page);
  await swap(page, was);
  await openExport(page);
  await checked(page, 2);
  await releaseRead(page);
  await checked(page, 2);
  await offered(page, EXPORT);
});

test('a folder outside the project is remembered, then one inside is picked: one warning, a second pick is taken', async ({
  page,
}) => {
  await start(page, 'ru', { exportFolders: { [DIR]: OUT } });
  await swap(page, NEW);
  const before = await disk(page);

  await openExport(page);
  await checked(page, 1);
  await offered(page, OUT);
  await answerPicker(page, `${DIR}/docs`);
  await byTestId(page, 'export-choose-folder').click();
  await withheld(page);
  expect(await disk(page)).toEqual(before);
  expect(await onDisk(page, `${DIR}/docs`)).toBe(false);
  await byTestId(page, 'export-choose-folder').click();
  await offered(page, `${DIR}/docs`);
  expect(await disk(page)).toEqual(before);
});

test("after the warning a folder outside the project is picked, then one inside: the user's choice is taken", async ({
  page,
}) => {
  await start(page);
  await swap(page, NEW);
  await openExport(page);
  await withheld(page);
  await answerPicker(page, OUT);
  await byTestId(page, 'export-choose-folder').click();
  await offered(page, OUT);
  await answerPicker(page, `${DIR}/docs`);
  await byTestId(page, 'export-choose-folder').click();
  await offered(page, `${DIR}/docs`);
});

test('Escape and repeated presses before the press check answers: one check, nothing written', async ({
  page,
}) => {
  await start(page);
  await openExport(page);
  await checked(page, 1);
  await swap(page, NEW);
  const before = await diskFiles(page);

  await holdNextRead(page);
  await byTestId(page, 'export-run').dblclick();
  await byTestId(page, 'export-run').click({ force: true });
  await expect(byTestId(page, 'export-run')).toBeDisabled();
  await expect(byTestId(page, 'export-cancel')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);
  await expect(byTestId(page, 'export-panel')).toBeVisible();
  expect((await readProbe(page)).reads).toBe(2);
  await releaseRead(page);
  await withheld(page);
  await expect(byTestId(page, 'export-choose-folder')).toBeFocused();
  expect(await diskFiles(page)).toEqual(before);
  await closeExport(page);
  await openExport(page);
  await withheld(page);
});

test('"Export" twice in a row before the check answers: one check, one export', async ({
  page,
}) => {
  await start(page, 'ru', { exportFolders: { [DIR]: `${DIR}/docs` } });
  await openExport(page);
  await checked(page, 1);
  await holdNextRead(page);
  await byTestId(page, 'export-run').dblclick();
  await byTestId(page, 'export-run').click({ force: true });
  expect((await readProbe(page)).reads).toBe(2);
  await releaseRead(page);
  await expect(byTestId(page, 'export-result')).toBeVisible();
  expect((await readProbe(page)).writes.filter((write) => write.endsWith('.md'))).toEqual([
    `${DIR}/docs/x.md`,
  ]);
});

test('an export succeeds, the project is swapped, pressed again: nothing written, the file list is removed', async ({
  page,
}) => {
  await start(page);
  await openExport(page);
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result')).toBeVisible();
  await swap(page, { ...NEW, ...theirs(['x.md']) });
  const before = await diskFiles(page);

  await byTestId(page, 'export-run').click();
  await withheld(page);
  await expect(byTestId(page, 'export-result')).toHaveCount(0);
  await expect(byTestId(page, 'export-choose-folder')).toBeFocused();
  expect(await diskFiles(page)).toEqual(before);
});

test('a choice made in the sheet dialog does not apply in the dialog of the "Contracts" view', async ({
  page,
}) => {
  await start(page);
  await swap(page, NEW);
  await openExport(page);
  await withheld(page);
  await answerPicker(page, `${DIR}/docs`);
  await byTestId(page, 'export-choose-folder').click();
  await offered(page, `${DIR}/docs`);
  await closeExport(page);
  await clickEdge(page, 'e_1');
  await enterContracts(page);
  const before = await diskFiles(page);

  await openExport(page);
  await withheld(page);
  expect(await diskFiles(page)).toEqual(before);
});

for (const found of ['on opening', 'on a press'] as const) {
  test(`a warning raised ${found} does not stay after the folder comes back`, async ({ page }) => {
    await start(page);
    let was: FileTexts;

    if (found === 'on opening') {
      was = await swap(page, NEW);
      await openExport(page);
    } else {
      await openExport(page);
      await offered(page, EXPORT);
      await checked(page, 1);
      was = await swap(page, NEW);
      await byTestId(page, 'export-run').click();
    }

    await withheld(page);
    await closeExport(page);
    await swap(page, was);
    const before = await disk(page);

    await openExport(page);
    await offered(page, EXPORT);
    await byTestId(page, 'export-run').click();
    await expect(byTestId(page, 'export-result')).toBeVisible();
    const after = await disk(page);

    expect(added(after, before)).toEqual([`${EXPORT}/x.md`]);
    expect(after).toMatchObject(before);
  });
}
