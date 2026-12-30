// SSD-479 CT-T6 (возврат): запись файла контрактов при нескольких связях с контрактами — US-16, FR-96 (S-16.1,
// S-16.2 на мире из трёх связей). Правка контракта ОДНОЙ связи → запись → C на диске хранит контракты КАЖДОЙ связи
// ровно такими, как их положили (ожидания заданы здесь руками, не из кода), и после перезапуска все контракты видны.
// Свидетель подсадки лида LEAD-last-edge-dropped (контракты последней связи теряются при записи, ≥ 2 связей).
import { expect, test, type Locator, type Page } from '@playwright/test';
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
import { enterContracts, fileText, http, openWorld, selectEdge, type World } from './support/world';

test.use({ locale: 'en-US' });

const SAVE = 'ControlOrMeta+s';

// идентификаторы связей по возрастанию (порядок ключей edges в C): e1 — первая, e3 — последняя
const LIST = http('c_list', { title: 'List invoices', method: 'GET', path: '/invoices' });
const PAY = http('c_pay', { title: 'Pay', method: 'POST', path: '/pay', description: 'pay it' });
const POST = http('c_post', {
  title: 'Post entry',
  method: 'POST',
  path: '/entries',
  description: 'ledger',
});
const C0: Record<string, UnknownRecord[]> = {
  e1_web_auth: [TOKEN],
  e2_auth_bill: [LIST, PAY],
  e3_bill_ledger: [POST],
};
/** Три связи с контрактами и одна без них (её в C быть не должно). */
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
  contracts: C0,
};
/** Связь → (узел-источник, сосед, заголовки контрактов в списке). */
const EDGES: [string, string, string, string[]][] = [
  ['e1_web_auth', 'Web App', 'Auth Service', ['Issue token']],
  ['e2_auth_bill', 'Auth Service', 'Billing', ['List invoices', 'Pay']],
  ['e3_bill_ledger', 'Billing', 'Ledger', ['Post entry']],
];

function visible(page: Page, id: string): Locator {
  return page.locator(`[data-testid=${id}]:visible`).first();
}

async function setAutosave(page: Page, on: boolean): Promise<void> {
  const autosaveSwitch = visible(page, 'autosave-switch');

  if ((await autosaveSwitch.getAttribute('aria-checked')) !== String(on)) {
    await autosaveSwitch.click();
  }

  await expect(autosaveSwitch).toHaveAttribute('aria-checked', String(on));
}

/** Описание первого контракта связи `from → to` меняется на `text` в режиме правки детали. */
async function editFirst(page: Page, from: string, to: string, text: string): Promise<void> {
  await selectEdge(page, from, to);
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  await box(editor(page), 'Behavior').fill(text);
}

/** C на диске, разобранный; null — файла нет. */
async function readContracts(page: Page, contractsPath: string): Promise<ContractsFile | null> {
  const text = await fileText(page, contractsPath);

  return text === null ? null : (JSON.parse(text) as ContractsFile);
}

/** После перезапуска: у каждой связи с контрактами число и заголовки контрактов прежние, у связи без них — нет. */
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

  // правка дошла до перезапуска; связь без контрактов их не получила
  await selectEdge(page, 'Web App', 'Ledger');
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/Contracts\s*[1-9]/);
}

test('S-16.2 Ctrl+S правка контракта первой из трёх связей: C хранит контракты каждой связи, после перезапуска все на месте', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, WORLD);

  await setAutosave(page, false);
  await editFirst(page, 'Web App', 'Auth Service', 'Новое');
  await page.keyboard.press(SAVE);
  await saved(page);
  const expected = { ...C0, e1_web_auth: [{ ...TOKEN, description: 'Новое' }] };

  await expect
    .poll(async () => (await readContracts(page, contractsPath))?.edges, { timeout: 5_000 })
    .toEqual(expected);
  // ключи edges — ровно три связи с контрактами, по возрастанию; связи без контрактов нет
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

  await setAutosave(page, true);
  await editFirst(page, 'Billing', 'Ledger', 'Новое');
  const expected = { ...C0, e3_bill_ledger: [{ ...POST, description: 'Новое' }] };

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
