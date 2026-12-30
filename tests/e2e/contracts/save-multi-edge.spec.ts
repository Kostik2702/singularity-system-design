// An edit of one edge writes the contracts of every edge, as they were put; the expected ones are typed here by hand.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  box,
  editor,
  rows,
  saved,
  TOKEN,
  type ContractsFile,
  type UnknownRecord,
} from '@tests/fixtures/contracts/two-files';
import { setAutosave } from '@tests/fixtures/contracts/states';
import type { EdgeEnds } from '@/model/fixtures-graph';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { enterContracts, fileText, openWorld, selectEdge, type World } from './support/world';

test.use({ locale: 'en-US' });

const SAVE = 'ControlOrMeta+s';

// Ids of the edges in ascending order, the order of the keys in the contracts file: e1 first, e3 last
const LIST = createHttpEntry('c_list', {
  title: 'List invoices',
  method: 'GET',
  path: '/invoices',
});
const PAY = createHttpEntry('c_pay', {
  title: 'Pay',
  method: 'POST',
  path: '/pay',
  description: 'pay it',
});
const POST = createHttpEntry('c_post', {
  title: 'Post entry',
  method: 'POST',
  path: '/entries',
  description: 'ledger',
});
const INITIAL_CONTRACTS: Record<string, UnknownRecord[]> = {
  e1_web_auth: [TOKEN],
  e2_auth_bill: [LIST, PAY],
  e3_bill_ledger: [POST],
};
/** Three edges with contracts and one without, which must not get into the contracts file. */
const WORLD: World = {
  nodes: [
    { id: 'n_web', type: 'client', name: 'Web App', x: 80, y: 120 },
    { id: 'n_auth', type: 'service', name: 'Auth Service', x: 440, y: 120 },
    { id: 'n_bill', type: 'service', name: 'Billing', x: 440, y: 400 },
    { id: 'n_ledger', type: 'service', name: 'Ledger', x: 80, y: 400 },
  ],
  edges: [
    { id: 'e1_web_auth', type: 'http', from: 'n_web', to: 'n_auth' },
    { id: 'e2_auth_bill', type: 'http', from: 'n_auth', to: 'n_bill' },
    { id: 'e3_bill_ledger', type: 'http', from: 'n_bill', to: 'n_ledger' },
    { id: 'e4_web_ledger', type: 'http', from: 'n_web', to: 'n_ledger' },
  ],
  contracts: INITIAL_CONTRACTS,
};
/** An edge, its source node, the other node and the titles of the contracts in its list. */
const EDGES: [string, string, string, string[]][] = [
  ['e1_web_auth', 'Web App', 'Auth Service', ['Issue token']],
  ['e2_auth_bill', 'Auth Service', 'Billing', ['List invoices', 'Pay']],
  ['e3_bill_ledger', 'Billing', 'Ledger', ['Post entry']],
];

async function editFirst(page: Page, { from, to }: EdgeEnds, text: string): Promise<void> {
  await selectEdge(page, from, to);
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  await box(editor(page), 'Behavior').fill(text);
}

async function readContracts(page: Page, contractsPath: string): Promise<ContractsFile | null> {
  const text = await fileText(page, contractsPath);

  return text === null ? null : (JSON.parse(text) as ContractsFile);
}

async function allVisibleAfterReload(page: Page): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();

  for (const [, from, to, titles] of EDGES) {
    await selectEdge(page, from, to);
    await expect(byTestId(page, 'contracts-entry')).toHaveText(
      new RegExp(`Contracts\\s*${titles.length}$`),
    );
    await enterContracts(page);
    await expect(rows(page)).toHaveCount(titles.length);

    for (const [i, title] of titles.entries()) {
      await expect(rows(page).nth(i)).toContainText(title);
    }

    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(byTestId(page, 'canvas')).toBeVisible();
  }

  // The edit survived the restart; the edge without contracts got none
  await selectEdge(page, 'Web App', 'Ledger');
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/Contracts\s*[1-9]/);
}

test('S-16.2 Ctrl+S правка контракта первой из трёх связей: C хранит контракты каждой связи, после перезапуска все на месте', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, WORLD);

  await setAutosave(page, { isOn: false });
  await editFirst(page, { from: 'Web App', to: 'Auth Service' }, 'Новое');
  await page.keyboard.press(SAVE);
  await saved(page);
  const expected = { ...INITIAL_CONTRACTS, e1_web_auth: [{ ...TOKEN, description: 'Новое' }] };

  await expect
    .poll(async () => (await readContracts(page, contractsPath))?.edges, { timeout: 5_000 })
    .toEqual(expected);
  // The keys are exactly the three edges with contracts, in ascending order
  expect(Object.keys((await readContracts(page, contractsPath))!.edges)).toEqual([
    'e1_web_auth',
    'e2_auth_bill',
    'e3_bill_ledger',
  ]);
  await allVisibleAfterReload(page);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page).first()).toContainText('Issue token');
  await rows(page).first().locator('[data-row-key]').click();
  await expect(byTestId(page, 'contracts-view')).toContainText('Новое');
});

test('S-16.1 автосохранение правки контракта последней из трёх связей: C хранит контракты каждой связи, после перезапуска все на месте', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, WORLD);

  await setAutosave(page, { isOn: true });
  await editFirst(page, { from: 'Billing', to: 'Ledger' }, 'Новое');
  const expected = { ...INITIAL_CONTRACTS, e3_bill_ledger: [{ ...POST, description: 'Новое' }] };

  await expect
    .poll(async () => (await readContracts(page, contractsPath))?.edges, { timeout: 15_000 })
    .toEqual(expected);
  await saved(page);
  expect(await readContracts(page, contractsPath)).toMatchObject({
    formatVersion: 1,
    edges: expected,
  });
  await allVisibleAfterReload(page);
  await selectEdge(page, 'Billing', 'Ledger');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await expect(byTestId(page, 'contracts-view')).toContainText('Новое');
});
