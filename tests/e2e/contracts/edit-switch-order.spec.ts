// SSD-636 (перенос исследовательского X1 из SSD-625): Next на контракт другой формы (http → generic) —
// ни одно из новых полей не меняет value после монтирования. Раньше новые поля формы generic сначала коммитились со
// значениями прежнего контракта, затем исправлялись; 95 e2e и 189 unit этот порядок не ловили (подсадка P7 SSD-625:
// put данных в layout-эффекте вместо рендера). Ожидания — из критерия SSD-625 (AC2, смена формы), не из кода.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  AUTH_WORLD,
  enterContracts,
  http,
  openWorld,
  selectEdge,
  type World,
} from './support/world';

test.use({ locale: 'en-US' });

function editor(page: Page) {
  return byTestId(page, 'contract-editor');
}

const WORLD: World = {
  ...AUTH_WORLD,
  contracts: {
    e_web_auth: [
      http('c1', { method: 'POST', path: '/login', title: 'One' }),
      {
        id: 'c2',
        form: 'generic',
        operation: 'doThing',
        title: 'Two',
        input: [{ id: 'i1', name: 'inName', type: 'string' }],
      },
    ],
  },
};

test('Next to a contract of another form: no newly mounted input changes its value after mount', async ({
  page,
}) => {
  await openWorld(page, WORLD);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  // наблюдатель: запись на каждое изменение атрибута value у узла, добавленного после старта (сами узлы и их поля)
  await page.evaluate(() => {
    const testWindow = window as unknown as { __records: string[] };

    testWindow.__records = [];
    const added = new Set<Node>();
    const root = document.querySelector('[data-testid="contract-detail"]')!.parentElement!;

    new MutationObserver((list) => {
      for (const record of list) {
        if (record.type === 'childList') {
          record.addedNodes.forEach((node) => {
            added.add(node);
            (node as Element)
              .querySelectorAll?.('input,textarea')
              .forEach((field) => added.add(field));
          });
        }

        if (record.type === 'attributes' && added.has(record.target)) {
          testWindow.__records.push(
            `${(record.target as HTMLInputElement).name || (record.target as Element).getAttribute('data-field-name') || (record.target as Element).id}:${record.oldValue}->${(record.target as Element).getAttribute('value')}`,
          );
        }
      }
    }).observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['value'],
      attributeOldValue: true,
    });
  });
  await page.getByRole('button', { name: 'Next contract' }).click();
  // контроль: форма generic показана и наблюдатель видел её узлы (иначе пустой список ничего не доказывает)
  await expect(page.getByRole('textbox', { name: 'Operation name' })).toBeVisible();
  await expect(byTestId(page, 'contract-detail').locator('h2')).toContainText('Two');
  const recorded = await page.evaluate(
    () => (window as unknown as { __records: string[] }).__records,
  );

  expect(recorded).toEqual([]);
});
