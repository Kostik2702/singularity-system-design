// The settings window opened from the editor header; language and theme change on the open sheet.
import { expect, test, type Page } from '@playwright/test';
import { dropNode, nodes, openEmptySheet, byTestId } from './support';

test.use({ locale: 'en-US' });

function settingsButton(page: Page) {
  return byTestId(page, 'btn-settings');
}

/** The history has a step to undo, and the mark on the window shows whether the page was reloaded. */
async function openSheetWithNode(page: Page): Promise<void> {
  await openEmptySheet(page, { project: 'Settings' });
  await dropNode(page, 'service', { x: 300, y: 300 });
  await expect(byTestId(page, 'btn-undo')).toBeEnabled();

  await page.evaluate(() => {
    (window as unknown as { __sheetMarker: number }).__sheetMarker = 129;
  });
}

function isSameDocument(page: Page) {
  return page.evaluate(
    () => (window as unknown as { __sheetMarker?: number }).__sheetMarker === 129,
  );
}

async function chooseRussian(page: Page): Promise<void> {
  await byTestId(page, 'settings-language').click();
  await page.getByRole('option', { name: 'Русский', exact: true }).click();
}

test.describe('Editor: entry to the settings', () => {
  test('the settings button is last in the header and has a name', async ({ page }) => {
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

    expect(lastTestId, 'the last header button').toBe('btn-settings');
    const exportBox = (await byTestId(page, 'btn-export').boundingBox())!;
    const settingsBox = (await button.boundingBox())!;

    expect(settingsBox.x, 'right of "Export"').toBeGreaterThanOrEqual(
      exportBox.x + exportBox.width,
    );
  });

  test('a click on the settings button opens the settings dialog, not the export one', async ({
    page,
  }) => {
    await openSheetWithNode(page);

    await settingsButton(page).click();

    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    await expect(byTestId(page, 'export-dialog')).toHaveCount(0);
    await expect(byTestId(page, 'canvas')).toBeVisible();
    await expect(nodes(page)).toHaveCount(1);
  });

  test('choosing "Русский" in the dialog translates the header and the button name at once, without reload', async ({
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
    expect(await isSameDocument(page), 'the page was not reloaded').toBe(true);
    await expect(nodes(page)).toHaveCount(1);

    await byTestId(page, 'settings-done').click();
    await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
    expect(await isSameDocument(page)).toBe(true);
  });

  test('the history is intact after changing the language in the dialog', async ({ page }) => {
    await openSheetWithNode(page);
    await settingsButton(page).click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    await chooseRussian(page);
    await byTestId(page, 'settings-done').click();
    await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);

    await expect(byTestId(page, 'btn-undo')).toBeEnabled();
    await byTestId(page, 'btn-undo').click();
    await expect(nodes(page)).toHaveCount(0);
    await expect(byTestId(page, 'btn-redo')).toBeEnabled();
    await byTestId(page, 'btn-redo').click();
    await expect(nodes(page)).toHaveCount(1);
  });

  test('the theme in the dialog changes the document data-theme on an open sheet without reload', async ({
    page,
  }) => {
    await openSheetWithNode(page);
    const html = page.locator('html');

    await settingsButton(page).click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    const themes = byTestId(page, 'settings-theme');

    await themes.getByRole('radio', { name: 'Light', exact: true }).click();
    await expect(html).toHaveAttribute('data-theme', 'light');
    expect(await isSameDocument(page), 'the page was not reloaded').toBe(true);
    await expect(nodes(page)).toHaveCount(1);
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();

    await themes.getByRole('radio', { name: 'Dark', exact: true }).click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(nodes(page)).toHaveCount(1);
  });

  test('closing the dialog ("Done" and Escape) returns focus to the settings button; Enter on it opens it', async ({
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

  test('the settings button tooltip is translated: "Settings", "Настройки" after changing the language', async ({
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
