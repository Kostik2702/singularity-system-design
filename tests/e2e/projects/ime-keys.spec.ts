// IME input goes through CDP, so it does not depend on layout or system; `seen` is the control that the page saw it.
// The rest: tests/features/ime-keys.test.tsx.
import { expect, test, type CDPSession, type Page, type Locator } from '@playwright/test';
import { openEmptySheet } from '@tests/e2e/editor/support';
import { backToProjects, blank, gotoProjects, PERSIST_URL, rows, byTestId } from './support';

test.use({ locale: 'en-US' });

interface Seen {
  key: string;
  isComposing: boolean;
  keyCode: number;
  repeat: boolean;
  isField: boolean;
}

async function listen(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: unknown[] = [];

    Object.assign(window, { __seen: seen });
    document.addEventListener(
      'keydown',
      ({ key, isComposing, keyCode, repeat, target }) =>
        seen.push({
          key,
          isComposing,
          keyCode,
          repeat,
          isField: target instanceof HTMLInputElement,
        }),
      true,
    );
  });
}

function seen(page: Page) {
  return page.evaluate(() => (window as unknown as { __seen: Seen[] }).__seen.splice(0));
}

function compose(cdp: CDPSession, text: string) {
  return cdp.send('Input.imeSetComposition', {
    text,
    selectionStart: text.length,
    selectionEnd: text.length,
  });
}

async function press(cdp: CDPSession, keyCode: number): Promise<void> {
  const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: keyCode };

  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
}

function projectField(page: Page) {
  return page.getByRole('dialog').getByLabel('Project name');
}

function schemaField(page: Page) {
  return page.getByRole('textbox', { name: 'Diagram name' });
}

function schemas(page: Page) {
  return byTestId(page, 'schema-item');
}

async function expectFieldKept(field: Locator, value: string): Promise<void> {
  await expect(field).toHaveValue(value);
  await expect(field).toBeFocused();
}

test('S-7 окно «Создать проект»: Enter ввода проект не создаёт, обычный Enter создаёт один', async ({
  page,
}) => {
  await gotoProjects(page);
  await byTestId(page, 'create-project').click();
  const field = projectField(page);

  await expect(field).toBeFocused();
  await listen(page);
  const cdp = await page.context().newCDPSession(page);

  await compose(cdp, 'にほん');
  await expect(field).toHaveValue('にほん');
  await press(cdp, 13);
  expect(await seen(page)).toEqual([
    { key: 'Enter', isComposing: true, keyCode: 13, repeat: false, isField: true },
  ]);
  await expectFieldKept(field, 'にほん');

  // WebKit sends the same Enter once more after composition has ended
  await cdp.send('Input.insertText', { text: '日本' });
  await press(cdp, 229);
  expect(await seen(page)).toEqual([
    { key: 'Enter', isComposing: false, keyCode: 229, repeat: false, isField: true },
  ]);
  await expectFieldKept(field, '日本');

  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  await backToProjects(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).getByText('日本', { exact: true })).toBeVisible();
});

test('S-8 щелчок мимо посреди составного ввода сохраняет схему один раз', async ({ page }) => {
  await openEmptySheet(page, { project: 'IME', url: PERSIST_URL });
  await expect(schemas(page)).toHaveCount(1);
  await byTestId(page, 'create-schema').click();
  const field = schemaField(page);

  await expect(field).toBeFocused();
  await listen(page);
  const cdp = await page.context().newCDPSession(page);

  await compose(cdp, 'にほん');
  await expect(field).toHaveValue('にほん');
  await press(cdp, 13);
  expect(await seen(page)).toEqual([
    { key: 'Enter', isComposing: true, keyCode: 13, repeat: false, isField: true },
  ]);
  await expectFieldKept(field, 'にほん');
  await expect(schemas(page)).toHaveCount(1);

  await blank(page);
  await expect(field).toHaveCount(0);
  await expect(schemas(page)).toHaveText(['Diagram 1', 'にほん']);

  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
  await page.reload();
  await byTestId(page, 'project-row').click();
  await expect(schemas(page)).toHaveText(['Diagram 1', 'にほん']);
});

/** Playwright sends a repeated `down` of a pressed key as auto-repeat. */
async function hold(page: Page): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await page.keyboard.down('Enter');
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
  }

  await page.keyboard.up('Enter');
}

/** Control: the press began on the button and the repeats reached the field. */
async function expectHeld(page: Page): Promise<void> {
  const keys = await seen(page);

  expect(keys[0]).toMatchObject({ repeat: false, isField: false });
  expect(keys.filter((key) => key.repeat && key.isField).length).toBeGreaterThan(1);
}

test('FR-4 Enter зажат на «Создать проект»: окно открыто, ошибки пустого названия нет', async ({
  page,
}) => {
  await gotoProjects(page);
  await listen(page);
  await byTestId(page, 'create-project').focus();
  await hold(page);
  const field = projectField(page);

  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  await expect(page.getByText('Enter a name')).toHaveCount(0);
  await expectHeld(page);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Enter a name')).toBeVisible();
});

test('FR-4 Enter зажат на «+» списка схем: поле открыто, схема не создана', async ({ page }) => {
  await openEmptySheet(page, { project: 'Held', url: PERSIST_URL });
  await listen(page);
  await byTestId(page, 'create-schema').focus();
  await hold(page);
  await expect(schemas(page)).toHaveText(['Diagram 1']);
  await expect(schemaField(page)).toBeFocused();
  await expect(schemaField(page)).toHaveValue('Diagram 2');
  await expectHeld(page);
  await page.keyboard.press('Enter');
  await expect(schemaField(page)).toHaveCount(0);
  await expect(schemas(page)).toHaveText(['Diagram 1', 'Diagram 2']);
});
