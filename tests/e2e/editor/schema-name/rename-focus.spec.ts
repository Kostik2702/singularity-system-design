/// <reference lib="dom" />
// The focus of a rename that is refused, with the timers and the focus of a real browser.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { failNextWrite, setDelay } from '@tests/e2e/save/support';
import { fileOf } from '@tests/e2e/save/held-support';
import {
  FIRST,
  createByEnter,
  editor,
  field,
  item,
  start,
} from '@tests/e2e/editor/schema-name/name-steps';

const PAY = 'Оплата';
const STORE = 'Склад';
const NEW_NAME = 'Платежи';
const WRITE_DELAY_MS = 400;
/** The rows after the field and their buttons; the next stop is outside the list. */
const MAX_TABS = 4;

test.use({ locale: 'ru-RU' });

interface FocusLogWindow {
  focusLog: string[];
}

async function seed(page: Page) {
  await start(page);
  await createByEnter(page, PAY);
  await createByEnter(page, STORE);
}

async function watchFocus(page: Page) {
  await page.evaluate(() => {
    const log: string[] = [];

    (window as unknown as { focusLog: string[] }).focusLog = log;

    document.addEventListener('focusin', (event) => {
      const target = event.target as Element;
      const row = target.closest('[data-schema-id]');
      const isPlus = target.getAttribute('data-testid') === 'create-schema';
      const name = row ? `row:${row.textContent}` : (target.getAttribute('data-testid') ?? '');

      log.push(isPlus ? '+' : name);
    });
  });
}

async function strangers(page: Page) {
  const log = await page.evaluate(() => (window as unknown as FocusLogWindow).focusLog);

  return log.filter((label) => label === '+' || (label.startsWith('row:') && !label.includes(PAY)));
}

/** Presses the pencil and confirms the name in one task, before any timer of the row can run. */
async function confirmAtOnce(page: Page) {
  await item(page, PAY).evaluate(async (row, name) => {
    const pencil = row.querySelector<HTMLButtonElement>('button[aria-label="Переименовать"]');

    pencil?.focus();
    pencil?.click();
    // React draws the field in a microtask, still ahead of every timer
    await Promise.resolve();
    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="schema-name-editor"] input',
    );
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

    if (!input || !setValue) {
      throw new Error('no name field');
    }

    setValue.call(input, name);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }, NEW_NAME);
}

async function expectRefusedField(page: Page) {
  await expect(field(page)).toBeEnabled();
  await expect(field(page)).toHaveValue(NEW_NAME);
  await expect(field(page)).toBeFocused();
}

async function prepare(page: Page, delayMs: number) {
  await seed(page);
  await setDelay(page, delayMs);
  await failNextWrite(page);
  await watchFocus(page);
}

for (const [when, delayMs] of [
  ['at once', 0],
  ['later', WRITE_DELAY_MS],
] as const) {
  test(`keeps the focus in the field when the write is refused ${when}`, async ({ page }) => {
    await prepare(page, delayMs);

    await confirmAtOnce(page);

    await expectRefusedField(page);
    expect(await strangers(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(editor(page)).toHaveCount(0);
    await expect(item(page, PAY)).toBeVisible();
  });
}

test('gives a key pressed during the write to no other row', async ({ page }) => {
  await prepare(page, WRITE_DELAY_MS);
  const open = await item(page, STORE).getAttribute('data-active');

  await confirmAtOnce(page);
  await expect(field(page)).toBeDisabled();
  await page.keyboard.press('Enter');

  await expectRefusedField(page);
  expect(await strangers(page)).toEqual([]);
  await expect(item(page, STORE)).toHaveAttribute('data-active', open ?? '');
  await expect(editor(page)).toHaveCount(1);
});

test('leaves the focus on a button the person tabbed to during the write', async ({ page }) => {
  await prepare(page, WRITE_DELAY_MS);
  await confirmAtOnce(page);
  await expect(field(page)).toBeDisabled();
  const list = byTestId(page, 'schema-list');

  // Tabbing from the written field goes on through the rows below it
  for (let presses = 0; presses < MAX_TABS; presses += 1) {
    await page.keyboard.press('Tab');
  }

  const isInList = await list.evaluate((element) => element.contains(document.activeElement));
  const chosen = await page.evaluateHandle(() => document.activeElement);

  await expect(field(page)).toBeEnabled();

  await expect(field(page)).toHaveValue(NEW_NAME);
  expect(isInList).toBe(false);
  expect(await chosen.evaluate((element) => element === document.activeElement)).toBe(true);
});

async function keepsFieldAfterDeletion(page: Page, openName: string) {
  await seed(page);
  await item(page, openName).getByText(openName, { exact: true }).click();
  await expect(item(page, openName)).toHaveAttribute('data-active', 'true');
  const file = await fileOf(page, PAY);

  await setDelay(page, WRITE_DELAY_MS);
  await item(page, STORE).hover();
  await item(page, STORE).getByRole('button', { name: 'Удалить схему' }).click();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();

  await page.evaluate((end) => {
    (
      window as unknown as { __SSD_TEST__: { failNextWrite(path: string): void } }
    ).__SSD_TEST__.failNextWrite(end);
  }, file);

  // The closed question gives the focus back before the keyboard goes on
  await expect(item(page, STORE).getByRole('button', { name: 'Удалить схему' })).toBeFocused();
  await watchFocus(page);
  await item(page, PAY).getByRole('button', { name: 'Переименовать' }).focus();
  await page.keyboard.press('Enter');
  await field(page).fill(NEW_NAME);
  await page.keyboard.press('Enter');
  await expect(item(page, STORE)).toHaveCount(1);

  await expect(item(page, STORE)).toHaveCount(0);
  await expectRefusedField(page);
  const log = await page.evaluate(() => (window as unknown as FocusLogWindow).focusLog);

  expect(log.filter((label) => label === `row:${FIRST}`)).toEqual([]);
}

test('keeps the field focused when an earlier deletion of a closed schema ends first', async ({
  page,
}) => {
  await keepsFieldAfterDeletion(page, FIRST);
});
