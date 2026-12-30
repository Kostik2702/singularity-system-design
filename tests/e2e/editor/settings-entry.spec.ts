// SSD-129 (по SSD-94): вход в окно настроек из шапки редактора; язык и тема меняются на открытом листе.
import { expect, test, type Page } from '@playwright/test';
import { dropNode, nodes, openEmptySheet, byTestId } from './support';

test.use({ locale: 'en-US' });

function settingsButton(page: Page) {
  return byTestId(page, 'btn-settings');
}

/** Лист с одним узлом: в истории есть что отменять, а метка на окне покажет перезагрузку страницы. */
async function openSheetWithNode(page: Page): Promise<void> {
  await openEmptySheet(page, { project: 'Settings' });
  await dropNode(page, 'service', { x: 300, y: 300 });
  await expect(byTestId(page, 'btn-undo')).toBeEnabled();
  await page.evaluate(() => {
    (window as unknown as { __sheetMarker: number }).__sheetMarker = 129;
  });
}

function sameDocument(page: Page) {
  return page.evaluate(
    () => (window as unknown as { __sheetMarker?: number }).__sheetMarker === 129,
  );
}

async function chooseRussian(page: Page): Promise<void> {
  await byTestId(page, 'settings-language').click();
  await page.getByRole('option', { name: 'Русский', exact: true }).click();
}

test.describe('Редактор: вход в настройки', () => {
  test('H1: кнопка настроек — последняя в шапке, названа, щелчок открывает окно настроек, а не экспорта', async ({
    page,
  }) => {
    await openSheetWithNode(page);
    const button = settingsButton(page);

    await expect(button).toHaveCount(1);
    await expect(button).toBeVisible();
    expect(await button.evaluate((element) => element.tagName)).toBe('BUTTON');
    await expect(
      page.locator('header').getByRole('button', { name: 'Settings', exact: true }),
    ).toHaveCount(1);

    const lastTestId = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('header button')];

      return buttons[buttons.length - 1]?.getAttribute('data-testid');
    });

    expect(lastTestId, 'последняя кнопка шапки').toBe('btn-settings');
    const exportBox = (await byTestId(page, 'btn-export').boundingBox())!;
    const settingsBox = (await button.boundingBox())!;

    expect(settingsBox.x, 'правее «Экспорт»').toBeGreaterThanOrEqual(exportBox.x + exportBox.width);

    await button.click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    await expect(byTestId(page, 'export-dialog')).toHaveCount(0);
    await expect(byTestId(page, 'canvas')).toBeVisible();
    await expect(nodes(page)).toHaveCount(1);
  });

  test('H2: язык «Русский» в окне сразу переводит шапку и имя кнопки; страница не перезагружается, история цела', async ({
    page,
  }) => {
    await openSheetWithNode(page);
    await settingsButton(page).click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    await chooseRussian(page);

    await expect(byTestId(page, 'btn-save')).toHaveText('Сохранить');
    await expect(byTestId(page, 'btn-export')).toHaveText('Экспорт');
    await expect(settingsButton(page)).toHaveAttribute('aria-label', 'Настройки');
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    expect(await sameDocument(page), 'страница не перезагружалась').toBe(true);
    await expect(nodes(page)).toHaveCount(1);

    await byTestId(page, 'settings-done').click();
    await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
    expect(await sameDocument(page)).toBe(true);
    await expect(byTestId(page, 'btn-undo')).toBeEnabled();
    await byTestId(page, 'btn-undo').click();
    await expect(nodes(page)).toHaveCount(0);
    await expect(byTestId(page, 'btn-redo')).toBeEnabled();
    await byTestId(page, 'btn-redo').click();
    await expect(nodes(page)).toHaveCount(1);
  });

  test('H3: тема в окне меняет data-theme документа на открытом листе без перезагрузки', async ({
    page,
  }) => {
    await openSheetWithNode(page);
    const html = page.locator('html');

    await settingsButton(page).click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    const themes = byTestId(page, 'settings-theme');

    await themes.getByRole('radio', { name: 'Light', exact: true }).click();
    await expect(html).toHaveAttribute('data-theme', 'light');
    expect(await sameDocument(page), 'страница не перезагружалась').toBe(true);
    await expect(nodes(page)).toHaveCount(1);
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();

    await themes.getByRole('radio', { name: 'Dark', exact: true }).click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(nodes(page)).toHaveCount(1);
  });

  test('H4: после закрытия окна («Готово» и Escape) фокус возвращается на кнопку настроек; Enter на кнопке открывает окно', async ({
    page,
  }) => {
    await openSheetWithNode(page);
    const button = settingsButton(page);

    await button.click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    await byTestId(page, 'settings-done').click();
    await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
    await expect(button).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    await expect(byTestId(page, 'export-dialog')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test('H5: подсказка кнопки настроек переведена: «Settings», после смены языка «Настройки»', async ({
    page,
  }) => {
    await openSheetWithNode(page);
    const button = settingsButton(page);

    await button.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Settings');

    await button.click();
    await chooseRussian(page);
    await expect(button).toHaveAttribute('aria-label', 'Настройки');
    await byTestId(page, 'settings-done').click();
    await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);

    await button.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Настройки');
  });
});
