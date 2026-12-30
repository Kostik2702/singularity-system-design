// Helpers on the list of the contracts that more than one suite needs.
import type { Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { rows } from '@tests/fixtures/contracts/two-files';
import { AUTH_WORLD, enterContracts, openWorld, selectEdge } from './world';

export function contractsView(page: Page) {
  return byTestId(page, 'contracts-view');
}

export function rowTarget(page: Page, i: number) {
  return rows(page).nth(i).locator('[data-row-key]');
}

/** The ids of the contracts in the order of the rows. */
export function order(page: Page) {
  return rows(page).evaluateAll((elements) =>
    elements.map((element) => (element as HTMLElement).dataset['contractId']),
  );
}

export async function openAuth(page: Page): Promise<void> {
  await openWorld(page, AUTH_WORLD);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
}
