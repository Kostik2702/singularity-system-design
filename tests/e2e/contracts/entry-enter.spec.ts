// Ways into the contracts view (docs/contracts/requirements.md). The sheet must be gone from the DOM inside it, so
// every entry test checks `.react-flow`.
import { expect, test, type Page } from '@playwright/test';
import { canvasOf, byTestId } from '@tests/e2e/editor/support';
import {
  AUTH_WORLD,
  TYPES_WORLD,
  clickEdge,
  enterContracts,
  QUEUE_WORLD,
  openWorld,
  selectEdge,
} from './support/world';

test.use({ locale: 'en-US' });

/** The control in the same place: the sheet was there before. */
async function expectNoSheet(page: Page): Promise<void> {
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(page.locator('.react-flow')).toHaveCount(0);
  await expect(canvasOf(page)).toHaveCount(0);
}

function trail(page: Page) {
  return page.getByRole('navigation', { name: 'Contracts' });
}

test.describe('entry from the panel', () => {
  test('entry from the panel of one edge: "Contracts" with count 2, the path, the sheet is not shown', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD, { schemaName: 'Overview' });
    // Control: before entering, the same query finds `.react-flow`.
    await expect(page.locator('.react-flow')).toHaveCount(1);
    await selectEdge(page, 'Web App', 'Auth Service');
    const entry = byTestId(page, 'contracts-entry');

    await expect(entry).toHaveAccessibleName('Contracts (2)');
    await entry.click();
    await expectNoSheet(page);
    await expect(byTestId(page, 'contracts-view')).toHaveAttribute('data-level', 'list');
    await expect(trail(page)).toContainText('Overview');
    await expect(trail(page)).toContainText('Web App → Auth Service · HTTP');
    await expect(
      page.getByRole('navigation', { name: 'Contracts' }).getByRole('button').first(),
    ).toHaveText('Overview');
  });

  const TYPES: [string, string, string?][] = [
    ['HTTP', 'e_http'],
    ['WebSocket', 'e_websocket', 'websocket'],
    ['gRPC', 'e_grpc', 'grpc'],
    ['Async', 'e_async', 'async'],
    ['Data', 'e_data', 'data'],
    ['Generic', 'e_generic', 'generic'],
  ];

  for (const [label, edgeId] of TYPES) {
    test(`the action exists for an edge of any type without contracts: ${label}`, async ({
      page,
    }) => {
      await openWorld(page, TYPES_WORLD);
      await selectEdge(page, `A ${edgeId.slice(2)}`, `B ${edgeId.slice(2)}`);
      await expect(byTestId(page, 'inspector-type')).toContainText(label);
      await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (0)');
    });
  }

  test('an edge of an unknown type from a file: "Contracts" with count 0, on entry new contracts get the Generic form', async ({
    page,
  }) => {
    await openWorld(page, TYPES_WORLD);
    await selectEdge(page, 'A soap', 'B soap');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (0)');
    await enterContracts(page);
    await expectNoSheet(page);
    await page.getByRole('button', { name: 'Add contract' }).click();
    await expect(
      page
        .getByRole('heading', { name: 'Contract not filled in', level: 2 })
        .or(page.getByRole('article')),
    ).toBeVisible();
    // The generic form has "Operation" and no HTTP "Path".
    await expect(page.getByRole('textbox', { name: 'Path', exact: true })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Operation name', exact: true })).toBeVisible();
  });

  test('a self-loop: the path ends with "Auth Service → Auth Service · Generic"', async ({
    page,
  }) => {
    await openWorld(page, TYPES_WORLD);
    await selectEdge(page, 'Auth Service', 'Auth Service');
    await enterContracts(page);
    await expectNoSheet(page);
    await expect(trail(page)).toContainText('Auth Service → Auth Service · Generic');
  });

  test('no entry for an unsuitable selection (node, note, empty space, queue)', async ({
    page,
  }) => {
    await openWorld(page, TYPES_WORLD);
    const entry = byTestId(page, 'contracts-entry');

    // Control: a single selected edge has the entry, by the same query.
    await selectEdge(page, 'A http', 'B http');
    await expect(entry).toHaveCount(1);

    for (const name of ['Auth Service', 'Orders Queue', 'TODO']) {
      await byTestId(page, 'canvas-node').filter({ hasText: name }).first().click();
      await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'node');
      await expect(entry, name).toHaveCount(0);
      await expect(byTestId(page, 'contracts-hint'), name).toHaveCount(0);
    }

    const canvasBox = (await canvasOf(page).boundingBox())!;

    await page.mouse.click(canvasBox.x + canvasBox.width - 30, canvasBox.y + 30);
    await expect(entry).toHaveCount(0);
    await expect(byTestId(page, 'contracts-hint')).toHaveCount(0);
  });

  test('two unrelated edges: no entry, the hint is shown', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_bau', 'Shift');
    await expect(byTestId(page, 'contracts-entry')).toHaveCount(0);
    await expect(byTestId(page, 'contracts-hint')).toBeVisible();
  });

  test('returning through the path in the top bar: "Overview" → sheet with the edge selected', async ({
    page,
  }) => {
    await openWorld(page, AUTH_WORLD, { schemaName: 'Overview' });
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await page.getByTestId('contract-row').first().locator('[data-row-key]').click();
    await expect(byTestId(page, 'contracts-view')).toHaveAttribute('data-level', 'detail');
    await expectNoSheet(page);
    await trail(page).getByRole('button', { name: 'Overview' }).click();
    await expect(canvasOf(page)).toBeVisible();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');
  });

  test('the number in the action updates after an edit: 0 → 1', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Auth Service', 'Billing');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (0)');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Add contract' }).click();
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to diagram' }).click();
    await expect(canvasOf(page)).toBeVisible();
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (1)');
  });

  test('a restart opens the schema view, not contracts', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await page.reload();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
    await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
    await expect(canvasOf(page)).toBeVisible();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
  });
});

test.describe('a chain through a queue', () => {
  const chainEntry = (page: Page) => byTestId(page, 'contracts-entry');

  test('entering a chain: the action "Contracts Order Service ⇄ Billing via Orders Queue"', async ({
    page,
  }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await expect(chainEntry(page)).toHaveCount(1);
    await expect(chainEntry(page)).toHaveAccessibleName(/Order Service.*Billing.*Orders Queue/);
    await chainEntry(page).click();
    await expectNoSheet(page);
  });

  const PAIRS: [string, string, string, boolean][] = [
    ['e_oq', 'e_qb', 'Order Service → Orders Queue + Orders Queue → Billing', true],
    ['e_qb', 'e_oq', 'in reverse order: the same entry', true],
    ['e_oq', 'e_iq', 'both publish to one queue', true],
    ['e_oq', 'e_bau', 'no common end', false],
    ['e_qb', 'e_bau', 'the common end is not a Queue', false],
    ['e_oq', 'e_qb_http', 'the second edge is not Async', false],
  ];

  for (const [first, second, label, has] of PAIRS) {
    test(`two edges are a chain: ${label} (${has ? 'there is an entry' : 'no entry'})`, async ({
      page,
    }) => {
      await openWorld(page, QUEUE_WORLD);
      await clickEdge(page, first);
      await clickEdge(page, second, 'Shift');

      if (has) {
        await expect(chainEntry(page)).toHaveCount(1);
      } else {
        await expect(chainEntry(page)).toHaveCount(0);
        await expect(byTestId(page, 'contracts-hint')).toBeVisible();
      }
    });
  }

  test('returning from a chain to the schema selects both edges', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await chainEntry(page).click();
    await expectNoSheet(page);
    await page.getByRole('button', { name: 'Back to diagram' }).click();
    await expect(canvasOf(page)).toBeVisible();
    const selected = page.locator('[data-testid=canvas-edge][data-selected=true]');

    await expect(selected).toHaveCount(2);
    await expect(selected.nth(0)).toHaveAttribute('data-edge-id', /e_oq|e_qb/);
    await expect(selected.nth(1)).toHaveAttribute('data-edge-id', /e_oq|e_qb/);
  });
});
