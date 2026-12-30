/// <reference lib="dom" />
// The schema name field and the rows of the list, shared by the files of this folder.
import { expect, type Locator, type Page } from '@playwright/test';
import { PERSIST_URL } from '@tests/e2e/save/support';
import { schemaItems } from '@tests/e2e/shared/locators';
import { openEmptySheet, byTestId } from '@tests/e2e/editor/support';

export const PROJECT = 'Имена';
export const FIRST = 'Схема 1';

export function item(page: Page, name: string): Locator {
  return schemaItems(page).filter({ has: page.getByText(name, { exact: true }) });
}

export function editor(page: Page): Locator {
  return byTestId(page, 'schema-name-editor');
}

export function field(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Название схемы' });
}

export async function start(page: Page): Promise<void> {
  await openEmptySheet(page, { project: PROJECT, url: PERSIST_URL });
  await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
}

export async function createByEnter(page: Page, name: string): Promise<void> {
  await byTestId(page, 'create-schema').click();
  await field(page).fill(name);
  await page.keyboard.press('Enter');
  await expect(editor(page)).toHaveCount(0);
  await expect(item(page, name).last()).toHaveAttribute('data-active', 'true');
}

export async function openRename(page: Page, name: string): Promise<void> {
  const row = item(page, name);

  await row.hover();
  await row.getByRole('button', { name: 'Переименовать' }).click();
  await expect(field(page)).toBeFocused();
}

export async function reloadProject(page: Page): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: PROJECT }).click();
  await expect(schemaItems(page).first()).toBeVisible();
}
