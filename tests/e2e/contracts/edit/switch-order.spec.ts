// After Next to a contract of another form no new input may change its value after mount: the fields must not show the
// previous contract's values first and be corrected later.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { editor } from '@tests/fixtures/contracts/two-files';
import { createHttpEntry } from '@/model/fixtures-contracts';
import {
  AUTH_WORLD,
  enterContracts,
  openWorld,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';

test.use({ locale: 'en-US' });

const WORLD: World = {
  ...AUTH_WORLD,
  contracts: {
    e_web_auth: [
      createHttpEntry('c1', { method: 'POST', path: '/login', title: 'One' }),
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

async function watchMountedValues(page: Page): Promise<void> {
  // Records every change of the value attribute on nodes added from now on, the inputs inside them included.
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
}

test('Next to a contract of another form: no newly mounted input changes its value after mount', async ({
  page,
}) => {
  await openWorld(page, WORLD);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  await watchMountedValues(page);
  await page.getByRole('button', { name: 'Next contract' }).click();
  // Control: the generic form is shown and the observer saw its nodes, or the empty list would prove nothing.
  await expect(page.getByRole('textbox', { name: 'Operation name' })).toBeVisible();
  await expect(byTestId(page, 'contract-detail').locator('h2')).toContainText('Two');
  const recorded = await page.evaluate(
    () => (window as unknown as { __records: string[] }).__records,
  );

  expect(recorded).toEqual([]);
});
