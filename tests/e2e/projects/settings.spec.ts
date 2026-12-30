import { expect, test, type Page } from '@playwright/test';
import type { Language } from '@/common/types/i18n/languages';
import {
  LANGUAGES,
  PERSIST_URL,
  TEXT,
  THEMES,
  appBackground,
  autosaveSwitch,
  backToProjects,
  chooseLanguage,
  chooseTheme,
  closeSettings,
  createProject,
  drawPair,
  expectTheme,
  gotoProjects,
  languageBox,
  nodeByName,
  openProject,
  openSettings,
  row,
  settingsDialog,
  themeAttribute,
  themeGroup,
  byTestId,
} from './support';

async function expectProjectsIn(page: Page, pageLanguage: Language): Promise<void> {
  // A modal window hides the page from the accessibility tree, so getByRole would not find it.
  await expect(page.locator('h1')).toHaveText(TEXT[pageLanguage].projectsTitle);
  await expect(byTestId(page, 'create-project')).toContainText(TEXT[pageLanguage].newProject);

  for (const other of LANGUAGES.filter((language) => language !== pageLanguage)) {
    await expect(page.locator('h1')).not.toHaveText(TEXT[other].projectsTitle);
    await expect(byTestId(page, 'create-project')).not.toContainText(TEXT[other].newProject);
  }
}

test.describe('default language and system language', () => {
  test('the interface is English by default', async ({ page }) => {
    await gotoProjects(page);
    await expectProjectsIn(page, 'en');
  });

  for (const [locale, language] of [
    ['ru-RU', 'ru'],
    ['uk-UA', 'uk'],
    ['fr-FR', 'en'],
  ] as const) {
    test.describe(`system language ${locale}`, () => {
      test.use({ locale });

      test(`the interface is in "${language}"`, async ({ page }) => {
        await gotoProjects(page);
        await expectProjectsIn(page, language);
      });
    });
  }

  test.describe('system language ru, an explicit choice wins', () => {
    test.use({ locale: 'ru-RU' });

    test('after choosing uk in settings, a reload keeps uk, not the system language', async ({
      page,
    }) => {
      await gotoProjects(page);
      await expectProjectsIn(page, 'ru');
      await openSettings(page, 'ru');
      await chooseLanguage(page, 'uk');
      await expectProjectsIn(page, 'uk');
      await page.reload();
      await expectProjectsIn(page, 'uk');
    });
  });
});

test.describe('settings dialog', () => {
  test('dialog contents; the projects folder is shown; no error', async ({ page }) => {
    await gotoProjects(page);
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: 'Settings' });

    await expect(dialog).toBeVisible();
    await expect(languageBox(page)).toHaveRole('combobox');
    await expect(themeGroup(page).getByRole('radio')).toHaveCount(3);
    await expect(autosaveSwitch(page)).toHaveRole('switch');
    const folder = byTestId(page, 'settings-projects-folder');

    await expect(folder).toHaveText(/\S/);
    const shown = (await folder.textContent())!.trim();

    await closeSettings(page);
    await expect(byTestId(page, 'projects-root')).toHaveText(shown);
    await openSettings(page);
    await expect(byTestId(page, 'settings-change-folder')).toBeVisible();
    await expect(byTestId(page, 'settings-error')).toHaveCount(0);
  });

  test('Escape closes the dialog and focus returns to the settings button', async ({ page }) => {
    await gotoProjects(page);
    await openSettings(page);
    await page.keyboard.press('Escape');
    await expect(settingsDialog(page)).toBeHidden();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName,
        ),
      )
      .toBe('Settings');
  });
});

test('control: the new project dialog returns focus to the button that opened it', async ({
  page,
}) => {
  await gotoProjects(page);
  await byTestId(page, 'create-project').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(byTestId(page, 'create-project')).toBeFocused();
});

test.describe('language: applied at once and saved', () => {
  for (const language of LANGUAGES) {
    test(`switching to "${language}" shows at once with the dialog open, and survives a reload`, async ({
      page,
    }) => {
      await gotoProjects(page);
      // Another language first, so that choosing "en" is a change too and not the default
      const start: Language = language === 'ru' ? 'uk' : 'ru';

      await openSettings(page);
      await chooseLanguage(page, start);
      await expectProjectsIn(page, start);

      await chooseLanguage(page, language);
      await expect(settingsDialog(page)).toBeVisible();
      await expect(page.getByRole('dialog', { name: TEXT[language].settings })).toBeVisible();
      await expect(settingsDialog(page)).toContainText(TEXT[language].language);
      await expect(settingsDialog(page)).toContainText(TEXT[language].autosave);
      await expect(settingsDialog(page)).toContainText(TEXT[language].theme);
      await expect(byTestId(page, 'settings-done')).toHaveText(TEXT[language].done);
      await closeSettings(page);
      await expectProjectsIn(page, language);

      await page.reload();
      await expectProjectsIn(page, language);
      await openSettings(page, language);
      await expect(languageBox(page)).toContainText(TEXT[language].languageName);
      await expect(settingsDialog(page)).toContainText(TEXT[language].autosave);
    });
  }

  test('the language shows in the editor; data and type names are not translated', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Chat');
    await backToProjects(page);
    await openProject(page, row(page, 'Chat'));
    await drawPair(page, 'Gateway-A', 'Billing-B');
    await backToProjects(page);

    await openSettings(page);
    await chooseLanguage(page, 'ru');
    await closeSettings(page);
    await expect(row(page, 'Chat')).toHaveCount(1);
    await openProject(page, row(page, 'Chat'));
    await expect(page.getByRole('button', { name: TEXT.ru.back })).toBeVisible();
    await expect(page.getByRole('button', { name: TEXT.ru.newDiagram })).toBeVisible();
    await expect(page.getByText(TEXT.ru.diagrams, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: TEXT.en.back })).toHaveCount(0);
    // Type names of nodes stay English, typed names are untouched
    await expect(page.getByTestId('palette-item').filter({ hasText: 'Service' })).toHaveCount(1);
    await expect(nodeByName(page, 'Gateway-A')).toHaveCount(1);
    await expect(nodeByName(page, 'Billing-B')).toHaveCount(1);
    await backToProjects(page, 'ru');
    await expect(row(page, 'Chat')).toContainText('1 схема');
  });

  test('the language from one run does not leak into a new browser context', async ({
    page,
    browser,
  }) => {
    await gotoProjects(page);
    await openSettings(page);
    await chooseLanguage(page, 'uk');
    await closeSettings(page);
    await expectProjectsIn(page, 'uk');
    await page.reload();
    await expectProjectsIn(page, 'uk'); // Control: in this context the language really was saved

    const other = await browser.newContext();

    try {
      const fresh = await other.newPage();

      await fresh.goto(PERSIST_URL);
      await expectProjectsIn(fresh, 'en');
      expect(await themeAttribute(fresh)).toBe('dark');
    } finally {
      await other.close();
    }
  });
});

test.describe('theme: applied at once and saved', () => {
  test('dark by default', async ({ page }) => {
    await gotoProjects(page);
    await expectTheme(page, 'dark');
  });

  for (const theme of THEMES) {
    test(`switching to "${theme}" shows at once (attribute and background colour) and is saved`, async ({
      page,
    }) => {
      await gotoProjects(page);
      // The start is the opposite theme, so that a change is what is checked
      const other = theme === 'dark' ? 'light' : 'dark';

      await openSettings(page);
      await chooseTheme(page, 'en', other);
      await expectTheme(page, other);
      const otherBackground = await appBackground(page);

      await chooseTheme(page, 'en', theme);
      await expectTheme(page, theme);
      await expect(settingsDialog(page)).toBeVisible();
      await expect.poll(() => appBackground(page)).not.toBe(otherBackground);
      const background = await appBackground(page);

      await closeSettings(page);
      await expectTheme(page, theme);

      await page.reload();
      await expectTheme(page, theme);
      expect(await appBackground(page)).toBe(background);
      await openSettings(page);
      await expect(
        themeGroup(page).getByRole('radio', { name: theme === 'dark' ? 'Dark' : 'Light' }),
      ).toBeChecked();
    });
  }

  test('"Match system" follows the system setting', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await gotoProjects(page);
    await openSettings(page);
    await chooseTheme(page, 'en', 'system');
    await expectTheme(page, 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectTheme(page, 'dark');
  });

  test('the theme applies in the editor too', async ({ page }) => {
    await gotoProjects(page);
    await createProject(page, 'Chat');
    await backToProjects(page);
    await openSettings(page);
    await chooseTheme(page, 'en', 'light');
    await closeSettings(page);
    await openProject(page, row(page, 'Chat'));
    await expectTheme(page, 'light');
    const lightBackground = await appBackground(page);

    await backToProjects(page);
    await openSettings(page);
    await chooseTheme(page, 'en', 'dark');
    await closeSettings(page);
    await openProject(page, row(page, 'Chat'));
    await expectTheme(page, 'dark');
    expect(await appBackground(page)).not.toBe(lightBackground);
  });

  test('language and theme are saved independently', async ({ page }) => {
    await gotoProjects(page);
    await openSettings(page);
    await chooseLanguage(page, 'ru');
    await chooseTheme(page, 'ru', 'light');
    await closeSettings(page);
    await page.reload();
    await expectProjectsIn(page, 'ru');
    await expectTheme(page, 'light');
    await openSettings(page, 'ru');
    // Changing one must not roll back the other
    await chooseTheme(page, 'ru', 'dark');
    await page.reload();
    await expectProjectsIn(page, 'ru');
    await expectTheme(page, 'dark');
  });
});

test.describe('autosave and negative cases', () => {
  test('autosave is on by default; turning it off is saved and shows in the editor', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Chat');
    await backToProjects(page);
    await openSettings(page);
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'true');
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await closeSettings(page);

    await page.reload();
    await openSettings(page);
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await closeSettings(page);
    await openProject(page, row(page, 'Chat'));
    await expect(byTestId(page, 'autosave-switch')).toHaveAttribute('aria-checked', 'false');
  });

  test('closing the dialog (button and Escape) resets nothing', async ({ page }) => {
    await gotoProjects(page);
    await openSettings(page);
    await chooseLanguage(page, 'ru');
    await chooseTheme(page, 'ru', 'light');
    await autosaveSwitch(page).click();
    await closeSettings(page);
    await expectProjectsIn(page, 'ru');
    await expectTheme(page, 'light');

    await openSettings(page, 'ru');
    await page.keyboard.press('Escape');
    await expect(settingsDialog(page)).toBeHidden();
    await expectProjectsIn(page, 'ru');
    await expectTheme(page, 'light');

    await openSettings(page, 'ru');
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
  });

  test('reopening the dialog shows the current values, not the initial ones', async ({ page }) => {
    await gotoProjects(page);
    await openSettings(page);
    await expect(languageBox(page)).toContainText('English');
    await expect(themeGroup(page).getByRole('radio', { name: 'Dark' })).toBeChecked();
    await chooseLanguage(page, 'uk');
    await chooseTheme(page, 'uk', 'light');
    await closeSettings(page);
    await openSettings(page, 'uk');
    await expect(languageBox(page)).toContainText(TEXT.uk.languageName);
    await expect(themeGroup(page).getByRole('radio', { name: TEXT.uk.themeLight })).toBeChecked();
    await expect(
      themeGroup(page).getByRole('radio', { name: TEXT.uk.themeDark }),
    ).not.toBeChecked();
  });
});
