// Editing contracts of every form (docs/contracts/requirements.md). Autosave is on by default, so results are read from
// the contracts file in storage, not from component state.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { rows, contractsOnDisk } from '@tests/fixtures/contracts/two-files';
import {
  AUTH_WORLD,
  TYPES_WORLD,
  enterContracts,
  openWorld,
  selectEdge,
} from '@tests/e2e/contracts/support/world';
import { contractsView, rowTarget } from '@tests/e2e/contracts/support/rows';

test.use({ locale: 'en-US' });

async function openAuth(page: Page) {
  const { contractsPath } = await openWorld(page, AUTH_WORLD);

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);

  return contractsPath;
}

test.describe('creating, editing, deleting', () => {
  test('creating a contract and filling the common parts writes to the file', async ({ page }) => {
    const contractsPath = await openAuth(page);

    await page.getByRole('button', { name: 'Add contract' }).click();
    await expect(byTestId(page, 'contract-editor')).toBeVisible();
    await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/orders');
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('List orders');
    await page.getByRole('textbox', { name: 'Behavior', exact: true }).fill('Returns the orders');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.length === 3,
    );

    expect(contractsFile.edges.e_web_auth![2]).toMatchObject({
      form: 'http',
      path: '/orders',
      title: 'List orders',
      description: 'Returns the orders',
    });
    // The other edge must not get the contract.
    expect(contractsFile.edges.e_auth_bill ?? []).toHaveLength(0);
  });

  test('a non-JSON example warns, it is not forbidden: the value is saved', async ({ page }) => {
    const contractsPath = await openAuth(page);

    await rowTarget(page, 0).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('textbox', { name: 'Request body example' }).fill('not json {');
    await expect(page.getByRole('article')).toContainText(/JSON/);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.example === 'not json {',
    );
  });

  test('deleting a contract without a dialog and undoing it', async ({ page }) => {
    const contractsPath = await openAuth(page);

    await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rows(page)).toHaveCount(1);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.length === 1,
    );
    await byTestId(page, 'btn-undo').click();
    await expect(rows(page)).toHaveCount(2);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.length === 2,
    );
  });

  test('deleting with a key in the list', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 1).focus();
    await page.keyboard.press('Delete');
    await expect(rows(page)).toHaveCount(1);
    await expect(rowTarget(page, 0)).toHaveAccessibleName('Login, POST /login');
  });
});

test.describe('six forms', () => {
  const FORMS: [string, string][] = [
    ['HTTP', 'http'],
    ['WebSocket', 'websocket'],
    ['gRPC', 'grpc'],
    ['Async', 'async'],
    ['Data', 'data'],
    ['Generic', 'generic'],
  ];

  for (const [label, key] of FORMS) {
    test(`${label}: a "${key}" form contract is created, the field is saved, the form matches the edge type`, async ({
      page,
    }) => {
      const { contractsPath } = await openWorld(page, TYPES_WORLD);

      await selectEdge(page, `A ${key}`, `B ${key}`);
      await enterContracts(page);
      await page.getByRole('button', { name: 'Add contract' }).click();
      const first = page.getByRole('article').getByRole('textbox').first();

      await first.fill('Probe42');
      await first.blur();
      const contractsFile = await contractsOnDisk(
        page,
        contractsPath,
        (contractsFile) => (contractsFile.edges[`e_${key}`]?.length ?? 0) === 1,
      );

      expect(contractsFile.edges[`e_${key}`]![0]!.form).toBe(key);
      expect(JSON.stringify(contractsFile.edges[`e_${key}`]![0])).toContain('Probe42');
      // No other edge type appears in the file.
      expect(Object.keys(contractsFile.edges)).toEqual([`e_${key}`]);
    });
  }
});

test.describe('duplicate and order', () => {
  test('duplicating an HTTP contract: a copy appears and opens in edit mode', async ({ page }) => {
    const contractsPath = await openAuth(page);

    await rows(page).first().getByRole('button', { name: 'Duplicate' }).click();
    await expect(byTestId(page, 'contract-editor')).toBeVisible();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.length === 3,
    );
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page)).toHaveCount(3);
  });

  test('moving down changes the order in the list and in the file', async ({ page }) => {
    const contractsPath = await openAuth(page);

    await rows(page).first().getByRole('button', { name: 'Move down' }).click();
    await expect(rowTarget(page, 0)).toHaveAccessibleName('GET /me, GET /me');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.id === 'c2',
    );

    expect(contractsFile.edges.e_web_auth!.map((contract) => contract.id)).toEqual(['c2', 'c1']);
  });

  test('filter: a match and no matches', async ({ page }) => {
    await openAuth(page);
    const filter = page.getByRole('searchbox', { name: 'Filter' });

    await filter.fill('login');
    await expect(rows(page)).toHaveCount(1);
    await filter.fill('zzzz-no-match');
    await expect(rows(page)).toHaveCount(0);
    await expect(contractsView(page)).toContainText(/no match|nothing found|No contracts match/i);
    await filter.fill('');
    await expect(rows(page)).toHaveCount(2);
  });
});
