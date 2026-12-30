import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { schemaItem } from './support';
import { trash, answerDelete } from './held-support';

export function schemaRow(page: Page, name: string) {
  return schemaItem(page, name).getByRole('button').first();
}

export async function confirmDelete(page: Page, name: string) {
  await trash(page, name);
  await answerDelete(page, 'Delete');
}

export function queueEdge(page: Page) {
  return page.locator('[data-testid=canvas-edge][data-edge-id="e_oq"]');
}

export async function backToSheet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to diagram' }).click();
  await expect(queueEdge(page)).toBeVisible();
}
