import { expect, test, type Page } from '@playwright/test';
import {
  LANGS,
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
  langBox,
  nodeByName,
  openProject,
  openSettings,
  row,
  settingsDialog,
  themeAttr,
  themeGroup,
  tid,
  type Lang,
} from './support';

/** Видны надписи языка `lang` на экране проектов и нет заглавия экрана на двух других. */
async function expectProjectsIn(page: Page, lang: Lang): Promise<void> {
  // Под открытым модальным окном содержимое страницы скрыто от дерева доступности, поэтому не getByRole.
  await expect(page.locator('h1')).toHaveText(TEXT[lang].projectsTitle);
  await expect(tid(page, 'create-project')).toContainText(TEXT[lang].newProject);

  for (const other of LANGS.filter((language) => language !== lang)) {
    await expect(page.locator('h1')).not.toHaveText(TEXT[other].projectsTitle);
    await expect(tid(page, 'create-project')).not.toContainText(TEXT[other].newProject);
  }
}

test.describe('язык по умолчанию и язык системы', () => {
  test('P8: по умолчанию интерфейс английский', async ({ page }) => {
    await gotoProjects(page);
    await expectProjectsIn(page, 'en');
  });

  for (const [locale, lang] of [
    ['ru-RU', 'ru'],
    ['uk-UA', 'uk'],
    ['fr-FR', 'en'],
  ] as const) {
    test.describe(`системный язык ${locale}`, () => {
      test.use({ locale });
      test(`P9: интерфейс на «${lang}»`, async ({ page }) => {
        await gotoProjects(page);
        await expectProjectsIn(page, lang);
      });
    });
  }

  test.describe('системный язык ru, явный выбор побеждает', () => {
    test.use({ locale: 'ru-RU' });
    test('P9b: выбрав uk в настройках, после перезагрузки остаётся uk, а не язык системы', async ({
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

test.describe('окно настроек', () => {
  test('P7, P23, P24: содержимое окна; папка проектов показана; ошибки нет', async ({ page }) => {
    await gotoProjects(page);
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: 'Settings' });

    await expect(dialog).toBeVisible();
    await expect(langBox(page)).toHaveRole('combobox');
    await expect(themeGroup(page).getByRole('radio')).toHaveCount(3);
    await expect(autosaveSwitch(page)).toHaveRole('switch');
    const folder = tid(page, 'settings-projects-folder');

    await expect(folder).toHaveText(/\S/);
    // тот же путь показан и на экране проектов
    const shown = (await folder.textContent())!.trim();

    await closeSettings(page);
    await expect(tid(page, 'projects-root')).toHaveText(shown);
    await openSettings(page);
    await expect(tid(page, 'settings-change-folder')).toBeVisible();
    await expect(tid(page, 'settings-error')).toHaveCount(0);
  });

  test('P25: Escape закрывает окно, фокус возвращается на кнопку настроек', async ({ page }) => {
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

test('P25b контроль: окно создания проекта возвращает фокус на кнопку, открывшую его', async ({
  page,
}) => {
  await gotoProjects(page);
  await tid(page, 'create-project').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(tid(page, 'create-project')).toBeFocused();
});

test.describe('язык: применяется сразу и сохраняется', () => {
  for (const lang of LANGS) {
    test(`P10, P11: смена на «${lang}» видна сразу, окно открыто; после перезагрузки сохранилась`, async ({
      page,
    }) => {
      await gotoProjects(page);
      // сначала уходим на другой язык, чтобы выбор «en» тоже был сменой, а не значением по умолчанию
      const start: Lang = lang === 'ru' ? 'uk' : 'ru';

      await openSettings(page);
      await chooseLanguage(page, start);
      await expectProjectsIn(page, start);

      await chooseLanguage(page, lang);
      // применилось сразу: окно всё ещё открыто и само переведено
      await expect(settingsDialog(page)).toBeVisible();
      await expect(page.getByRole('dialog', { name: TEXT[lang].settings })).toBeVisible();
      await expect(settingsDialog(page)).toContainText(TEXT[lang].language);
      await expect(settingsDialog(page)).toContainText(TEXT[lang].autosave);
      await expect(settingsDialog(page)).toContainText(TEXT[lang].theme);
      await expect(tid(page, 'settings-done')).toHaveText(TEXT[lang].done);
      await closeSettings(page);
      await expectProjectsIn(page, lang);

      await page.reload();
      await expectProjectsIn(page, lang);
      await openSettings(page, lang);
      await expect(langBox(page)).toContainText(TEXT[lang].langName);
      await expect(settingsDialog(page)).toContainText(TEXT[lang].autosave);
    });
  }

  test('P12, P21: язык виден в редакторе; данные и имена типов не переведены', async ({ page }) => {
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
    // имена типов узлов остаются английскими, введённые имена не тронуты
    await expect(page.getByTestId('palette-item').filter({ hasText: 'Service' })).toHaveCount(1);
    await expect(nodeByName(page, 'Gateway-A')).toHaveCount(1);
    await expect(nodeByName(page, 'Billing-B')).toHaveCount(1);
    await backToProjects(page, 'ru');
    await expect(row(page, 'Chat')).toContainText('1 схема');
  });

  test('P22: язык из прогона не протекает в новый контекст браузера', async ({ page, browser }) => {
    await gotoProjects(page);
    await openSettings(page);
    await chooseLanguage(page, 'uk');
    await closeSettings(page);
    await expectProjectsIn(page, 'uk');
    await page.reload();
    await expectProjectsIn(page, 'uk'); // контроль: в этом контексте язык действительно сохранён

    const other = await browser.newContext();

    try {
      const fresh = await other.newPage();

      await fresh.goto(PERSIST_URL);
      await expectProjectsIn(fresh, 'en');
      expect(await themeAttr(fresh)).toBe('dark');
    } finally {
      await other.close();
    }
  });
});

test.describe('тема: применяется сразу и сохраняется', () => {
  test('P13: по умолчанию тёмная', async ({ page }) => {
    await gotoProjects(page);
    await expectTheme(page, 'dark');
  });

  for (const theme of THEMES) {
    test(`P14, P15: смена на «${theme}» видна сразу (атрибут и цвет фона), сохраняется`, async ({
      page,
    }) => {
      await gotoProjects(page);
      // начальная точка противоположна выбираемой: проверяем именно смену
      const other = theme === 'dark' ? 'light' : 'dark';

      await openSettings(page);
      await chooseTheme(page, 'en', other);
      await expectTheme(page, other);
      const otherBg = await appBackground(page);

      await chooseTheme(page, 'en', theme);
      await expectTheme(page, theme);
      await expect(settingsDialog(page)).toBeVisible(); // окно ещё открыто: применилось сразу
      await expect.poll(() => appBackground(page)).not.toBe(otherBg);
      const bg = await appBackground(page);

      await closeSettings(page);
      await expectTheme(page, theme);

      await page.reload();
      await expectTheme(page, theme);
      expect(await appBackground(page)).toBe(bg);
      await openSettings(page);
      await expect(
        themeGroup(page).getByRole('radio', { name: theme === 'dark' ? 'Dark' : 'Light' }),
      ).toBeChecked();
    });
  }

  test('P14b: «Как в системе» следует настройке системы', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await gotoProjects(page);
    await openSettings(page);
    await chooseTheme(page, 'en', 'system');
    await expectTheme(page, 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectTheme(page, 'dark');
  });

  test('P16: тема действует и в редакторе', async ({ page }) => {
    await gotoProjects(page);
    await createProject(page, 'Chat');
    await backToProjects(page);
    await openSettings(page);
    await chooseTheme(page, 'en', 'light');
    await closeSettings(page);
    await openProject(page, row(page, 'Chat'));
    await expectTheme(page, 'light');
    const lightBg = await appBackground(page);

    await backToProjects(page);
    await openSettings(page);
    await chooseTheme(page, 'en', 'dark');
    await closeSettings(page);
    await openProject(page, row(page, 'Chat'));
    await expectTheme(page, 'dark');
    expect(await appBackground(page)).not.toBe(lightBg);
  });

  test('P17: язык и тема сохраняются независимо', async ({ page }) => {
    await gotoProjects(page);
    await openSettings(page);
    await chooseLanguage(page, 'ru');
    await chooseTheme(page, 'ru', 'light');
    await closeSettings(page);
    await page.reload();
    await expectProjectsIn(page, 'ru');
    await expectTheme(page, 'light');
    await openSettings(page, 'ru');
    // смена одного не откатывает другое
    await chooseTheme(page, 'ru', 'dark');
    await page.reload();
    await expectProjectsIn(page, 'ru');
    await expectTheme(page, 'dark');
  });
});

test.describe('автосохранение и отрицательные случаи', () => {
  test('P18: автосохранение включено по умолчанию; выключение сохраняется и видно в редакторе', async ({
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
    await expect(tid(page, 'autosave-switch')).toHaveAttribute('aria-checked', 'false');
  });

  test('P19: закрытие окна (кнопка и Escape) ничего не сбрасывает', async ({ page }) => {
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

  test('P20: повторное открытие окна показывает текущие, а не исходные значения', async ({
    page,
  }) => {
    await gotoProjects(page);
    await openSettings(page);
    await expect(langBox(page)).toContainText('English');
    await expect(themeGroup(page).getByRole('radio', { name: 'Dark' })).toBeChecked();
    await chooseLanguage(page, 'uk');
    await chooseTheme(page, 'uk', 'light');
    await closeSettings(page);
    await openSettings(page, 'uk');
    await expect(langBox(page)).toContainText(TEXT.uk.langName);
    await expect(themeGroup(page).getByRole('radio', { name: TEXT.uk.themeLight })).toBeChecked();
    await expect(
      themeGroup(page).getByRole('radio', { name: TEXT.uk.themeDark }),
    ).not.toBeChecked();
  });
});
