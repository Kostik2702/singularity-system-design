import type { Page, Locator } from '@playwright/test';
import { byTestId } from '@tests/e2e/save/support';

export function buttonNamed(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

export function anyDialog(page: Page): Locator {
  return page.getByRole('dialog');
}

export function diagramNameField(page: Page) {
  return page.getByRole('textbox', { name: 'Diagram name' });
}

export function pressExport(page: Page) {
  return byTestId(page, 'btn-export').click();
}

export function pressRedoShortcut(page: Page) {
  return page.keyboard.press('ControlOrMeta+Shift+z');
}

export function contractsBlockText(page: Page) {
  return byTestId(page, 'contracts-block-text');
}

export function alertOf(page: Page) {
  return page.getByRole('alert');
}

export function schemaItems(page: Page): Locator {
  return byTestId(page, 'schema-item');
}

/** A second down without up reaches the browser as an auto-repeat */
export async function holdKey(page: Page, key: string, repeats: number) {
  for (let i = 0; i <= repeats; i++) {
    await page.keyboard.down(key);
  }

  await page.keyboard.up(key);
}
