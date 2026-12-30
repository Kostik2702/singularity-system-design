// A contract row without its own id in the file (null, a primitive, an object without id) has no copy and delete.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { rows } from '@tests/fixtures/contracts/two-files';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { AUTH_WORLD, enterContracts, openWorld, selectEdge } from './support/world';
import { rowTarget } from './support/rows';

test.use({ locale: 'en-US' });

const DUP = { name: 'Duplicate', exact: true } as const;
const DEL = { name: 'Delete contract', exact: true } as const;

/** Rows 0-2 have no id, row 3 is soap with an id (an unknown form), row 4 is an ordinary http one. */
const RECORDS: unknown[] = [
  null,
  0,
  { form: 'http', method: 'GET', path: '/noid' },
  { id: 'x1', form: 'soap', title: 'Old' },
  createHttpEntry('c1', { title: 'One' }),
];
const NO_ID = [0, 1, 2];
const WITH_ID = [3, 4];

async function open(page: Page): Promise<void> {
  await openWorld(page, {
    ...AUTH_WORLD,
    contracts: { e_web_auth: RECORDS as Record<string, unknown>[] },
  });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(RECORDS.length);
}

test('list: null, 0 and an object without id have no buttons; soap with id and a plain one do', async ({
  page,
}) => {
  await open(page);

  for (const i of NO_ID) {
    await expect(rows(page).nth(i).getByRole('button', DUP)).toHaveCount(0);
    await expect(rows(page).nth(i).getByRole('button', DEL)).toHaveCount(0);
  }

  for (const i of WITH_ID) {
    await expect(rows(page).nth(i).getByRole('button', DUP)).toHaveCount(1);
    await expect(rows(page).nth(i).getByRole('button', DEL)).toHaveCount(1);
  }
});

test('detail: rows without id have no buttons, a plain one does', async ({ page }) => {
  await open(page);

  for (const i of NO_ID) {
    await rowTarget(page, i).click();
    await expect(byTestId(page, 'contracts-view')).toBeVisible();
    await expect(page.getByRole('button', DUP)).toHaveCount(0);
    await expect(page.getByRole('button', DEL)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(rows(page).first()).toBeVisible();
  }

  await rowTarget(page, 4).click();
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(page.getByRole('button', DUP)).toHaveCount(1);
  await expect(page.getByRole('button', DEL)).toHaveCount(1);
});

test('duplicating a plain one and deleting soap with id work, rows without id stay', async ({
  page,
}) => {
  await open(page);
  await rows(page).nth(4).getByRole('button', DUP).click();
  await expect(byTestId(page, 'contract-editor')).toBeVisible();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await expect(rows(page)).toHaveCount(RECORDS.length + 1);
  await rows(page).nth(3).getByRole('button', DEL).click();
  await expect(rows(page)).toHaveCount(RECORDS.length);

  for (const i of NO_ID) {
    await expect(rows(page).nth(i).getByRole('button', DEL)).toHaveCount(0);
  }
});
