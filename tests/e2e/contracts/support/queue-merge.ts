// Helpers of the suites on merging queue messages (edit-queue-merge*.spec.ts).
import { expect, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { editor, rows, type ContractsFile } from '@tests/fixtures/contracts/two-files';
import { clickEdge, enterContracts, openWorld, type World } from './world';

export const MERGED = 'The message matched the message on 1 connection and is now shared';
export const USED_ON_2 = 'This message is used on 2 connections';

export function announcement(page: Page): Locator {
  return byTestId(page, 'contracts-announcement');
}

export function behavior(page: Page): Locator {
  return editor(page).getByRole('textbox', { name: 'Behavior', exact: true });
}

export function description(contractsFile: ContractsFile, edgeId: string): unknown {
  return contractsFile.edges[edgeId]?.[0]?.['description'];
}

export function message(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    ...extra,
  };
}

/** Opens the world and the editor of the first message on the edge; returns the contracts file path. */
export async function openFirst(page: Page, world: World, edgeId: string): Promise<string> {
  const { contractsPath } = await openWorld(page, world);

  await clickEdge(page, edgeId);
  await enterContracts(page);
  await rows(page).nth(0).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();

  return contractsPath;
}

/** Clears the field and types the text key by key, as a user does. */
export async function retype(page: Page, field: Locator, text: string): Promise<void> {
  await field.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.type(text);
}
