// SSD-820 (тестер): в файле у двух сообщений очереди один id - цепочка и «Открыть на связи …» в настоящем браузере.
// Остальные сценарии - tests/features/contracts-edit/ssd820-repeat-rows.test.tsx.
import { expect, test, type Page } from '@playwright/test';
import { startLog, takeLog, touches, writesTo } from '@tests/fixtures/contracts/states';
import { rows } from '@tests/fixtures/contracts/two-files';
import { tid } from '@tests/e2e/editor/support';
import { QUEUE_WORLD, clickEdge, openWorld } from './support/world';

test.use({ locale: 'ru-RU' });

/** Запись узнают по имени поля payload: оно видно и в таблице полей, и в JSON детали. */
function msg(id: string, name: string, field: string) {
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
  e_oq: [msg('x', 'F1', 'pub_one'), msg('x', 'F2', 'pub_two')],
  e_qb: [msg('x', 'F1', 'read_one'), msg('x', 'F2', 'read_two')],
};
const FIELDS = ['pub_one', 'pub_two', 'read_one', 'read_two'];

async function expectOnly(page: Page, field: string) {
  const detail = tid(page, 'contract-detail');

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
    const { cPath } = await openWorld(page, { ...QUEUE_WORLD, contracts });

    await startLog(page);
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await tid(page, 'contracts-entry').click();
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
    await expect(tid(page, 'contracts-view')).toContainText('2 из 2');
    // файл прежний: просмотр ничего не пишет
    const log = await takeLog(page);

    expect(touches(log, cPath).length).toBeGreaterThan(0); // контроль: журнал видит чтение этого файла
    expect(writesTo(log, cPath)).toEqual([]);
    expect(noise.filter((text) => /same key/.test(text))).toEqual([]);
  });
}
