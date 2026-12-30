// Focus of the filtered contract list and a held key, which need a real browser. The other cases:
// tests/editor/contracts/list-filter-focus.test.tsx.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { rows } from '@tests/fixtures/contracts/two-files';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { holdKey } from '@tests/e2e/shared/locators';
import { AUTH_WORLD, enterContracts, openWorld, selectEdge } from './support/world';

function filter(page: Page) {
  return page.getByRole('searchbox', { name: 'Filter' });
}

function row(page: Page, id: string) {
  return page.locator(`[data-row-key="e_web_auth/${id}"]`);
}

/** The id of a contract is its title */
async function openList(page: Page, titles: string[], text = ''): Promise<void> {
  const contracts = titles.map((title, i) => createHttpEntry(title, { title, path: `/p${i}` }));

  await openWorld(page, { ...AUTH_WORLD, contracts: { e_web_auth: contracts } });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(titles.length);
  await expect(row(page, titles[0]!)).toBeFocused();

  if (text !== '') {
    await filter(page).click();
    await page.keyboard.type(text);
  }
}

async function expectRows(page: Page, ids: string[]) {
  await expect(rows(page)).toHaveCount(ids.length);
  const shownIds = await rows(page).evaluateAll((elements) =>
    elements.map((element) => (element as HTMLElement).dataset['contractId']),
  );

  expect(shownIds).toEqual(ids);
}

/** The focus must stay in the field */
async function pressInFilter(page: Page, key: string) {
  await page.keyboard.press(key);
  await expect(filter(page)).toBeFocused();
}

for (const [how, clear] of [
  ['Backspace', 'one by one'],
  ['button', 'one by one'],
  ['Delete', 'all, Backspace'],
  ['Delete', 'all, «u»'],
] as const) {
  test(`no visible rows left, focus in the filter field: ${how}; ${clear}`, async ({ page }) => {
    await openList(page, ['Login', 'Logout', 'Users'], 'logi');
    await expectRows(page, ['Login']);

    if (how === 'button') {
      await rows(page).first().hover();
      await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
    } else {
      await row(page, 'Login').focus();
      await page.keyboard.press(how);
    }

    await expect(page.getByText('Nothing found')).toBeVisible();
    await expect(filter(page)).toBeFocused();

    if (clear === 'one by one') {
      for (let i = 0; i < 4; i++) {
        await pressInFilter(page, 'Backspace');
      }
    } else {
      await pressInFilter(page, 'ControlOrMeta+a');
      await pressInFilter(page, clear === 'all, «u»' ? 'u' : 'Backspace');
    }

    await expect(filter(page)).toHaveValue(clear === 'all, «u»' ? 'u' : '');
    await expectRows(page, ['Logout', 'Users']);
    await pressInFilter(page, 'Backspace');
    await pressInFilter(page, 'Backspace');
    await expect(filter(page)).toHaveValue('');
    await expectRows(page, ['Logout', 'Users']);
  });
}

test('a renamed contract is hidden by the filter: after "Back to list" focus is in the filter field', async ({
  page,
}) => {
  await openList(page, ['Login', 'Logout', 'Users'], 'login');
  await row(page, 'Login').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Log');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await expect(filter(page)).toBeFocused();

  for (let i = 0; i < 'login'.length + 2; i++) {
    await pressInFilter(page, 'Backspace');
  }

  await expect(filter(page)).toHaveValue('');
  await expectRows(page, ['Login', 'Logout', 'Users']);
});

for (const key of ['Backspace', 'Delete']) {
  test(`holding ${key} deletes one contract, a new press the next one`, async ({ page }) => {
    await openList(page, ['A', 'B', 'C', 'D']);
    await row(page, 'B').focus();
    await holdKey(page, key, 5);
    await expectRows(page, ['A', 'C', 'D']);
    await expect(row(page, 'C')).toBeFocused();
    await expect(byTestId(page, 'contracts-announcement')).toHaveCount(1);
    await page.keyboard.press(key);
    await expectRows(page, ['A', 'D']);
    await expect(row(page, 'D')).toBeFocused();
    // Two presses are two history steps: holding added none
    await page.keyboard.press('ControlOrMeta+z');
    await expectRows(page, ['A', 'C', 'D']);
    await page.keyboard.press('ControlOrMeta+z');
    await expectRows(page, ['A', 'B', 'C', 'D']);
  });
}

test('the key is held while focus moves from the last visible row to the filter', async ({
  page,
}) => {
  await openList(page, ['Login', 'Logout', 'Users'], 'logi');
  await row(page, 'Login').focus();
  await holdKey(page, 'Backspace', 10);
  await expect(filter(page)).toBeFocused();
  // Control: the repeats reached the field and erased its text
  await expect(filter(page)).toHaveValue('');
  await expectRows(page, ['Logout', 'Users']);
});
