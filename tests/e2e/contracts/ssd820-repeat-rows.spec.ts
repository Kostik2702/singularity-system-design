// Two messages of a queue with one id in the file: the chain and "open on the connection" in the real browser.
// The rest is in tests/features/contracts-edit/ssd820-repeat-rows.test.tsx.
import { expect, test, type Page } from '@playwright/test';
import { startLog, takeLog, touches, writesTo } from '@tests/fixtures/contracts/states';
import { rows } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import { QUEUE_WORLD, clickEdge, openWorld } from './support/world';

test.use({ locale: 'ru-RU' });

/** A record is told by the name of its payload field, shown both in the table of fields and in the JSON. */
function messageContract(id: string, name: string, field: string) {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    payload: [{ id: 'p', name: field, type: 'string' }],
  };
}

const contracts = {
  e_oq: [messageContract('x', 'F1', 'pub_one'), messageContract('x', 'F2', 'pub_two')],
  e_qb: [messageContract('x', 'F1', 'read_one'), messageContract('x', 'F2', 'read_two')],
};
const FIELDS = ['pub_one', 'pub_two', 'read_one', 'read_two'];

async function expectOnly(page: Page, field: string) {
  const detail = byTestId(page, 'contract-detail');

  await expect(detail).toContainText(field);

  for (const other of FIELDS.filter((otherField) => otherField !== field)) {
    await expect(detail).not.toContainText(other);
  }
}

for (const [button, trail, field] of [
  ['Открыть на связи Order Service — Orders Queue', 'Order Service → Orders Queue', 'pub_two'],
  ['Открыть на связи Orders Queue — Billing', 'Orders Queue → Billing', 'read_two'],
] as const) {
  test(`S-1, S-2, S-8 повтор id в цепочке: «${button}»`, async ({ page }) => {
    const noise: string[] = [];

    page.on('console', (message) => {
      if (message.type() === 'error') {
        noise.push(message.text());
      }
    });

    const { contractsPath } = await openWorld(page, { ...QUEUE_WORLD, contracts });

    await startLog(page);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await byTestId(page, 'contracts-entry').click();
    await expect(rows(page)).toHaveCount(2);
    const target = (i: number) => rows(page).nth(i).locator('[data-row-key]');

    await expect(target(0)).toHaveAccessibleName(/^F1 @ orders/);
    await expect(target(1)).toHaveAccessibleName(/^F2 @ orders, повтор идентификатора/);
    await target(1).click();
    await expectOnly(page, 'pub_two');
    await page.keyboard.press('Escape');
    await expect(target(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: button, exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Контракты' })).toContainText(trail);
    await expectOnly(page, field);
    await expect(byTestId(page, 'contracts-view')).toContainText('2 из 2');
    // The file is as before: viewing writes nothing
    const log = await takeLog(page);

    expect(touches(log, contractsPath).length).toBeGreaterThan(0); // Control: the log sees the read of this file
    expect(writesTo(log, contractsPath)).toEqual([]);
    expect(noise.filter((text) => /same key/.test(text))).toEqual([]);
  });
}
