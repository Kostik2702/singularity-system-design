// SSD-800: фокус списка контрактов под фильтром и удержание клавиши в настоящем браузере. Сценарии S-2, S-6 (строка 1),
// S-8, S-10 тикета; остальные - tests/editor/contracts/list-filter-focus.test.tsx. Ожидания - из правил FR-1…FR-5.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { AUTH_WORLD, enterContracts, http, openWorld, selectEdge } from './support/world';

function filter(page: Page) {
  return page.getByRole('searchbox', { name: 'Filter' });
}

function row(page: Page, id: string) {
  return page.locator(`[data-row-key="e_web_auth/${id}"]`);
}

function rows(page: Page) {
  return byTestId(page, 'contract-row');
}

/** Связь с контрактами `titles` (id - само название), открыт их список. */
async function openList(page: Page, titles: string[], text = ''): Promise<void> {
  const contracts = titles.map((title, i) => http(title, { title, path: `/p${i}` }));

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
  const got = await rows(page).evaluateAll((elements) =>
    elements.map((element) => (element as HTMLElement).dataset['contractId']),
  );

  expect(got).toEqual(ids);
}

/** Нажатие в поле фильтра: фокус остаётся в нём. */
async function pressInFilter(page: Page, key: string) {
  await page.keyboard.press(key);
  await expect(filter(page)).toBeFocused();
}

/** Одно нажатие и `repeats` автоповторов (повторный down без up браузер получает с `repeat`). */
async function hold(page: Page, key: string, repeats: number) {
  for (let i = 0; i <= repeats; i++) {
    await page.keyboard.down(key);
  }

  await page.keyboard.up(key);
}

for (const [how, clear] of [
  ['Backspace', 'one by one'],
  ['button', 'one by one'],
  ['Delete', 'all, Backspace'],
  ['Delete', 'all, «u»'],
] as const) {
  test(`S-2 видимых не осталось, фокус в поле фильтра: ${how}; ${clear}`, async ({ page }) => {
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

test('S-6 переименованный контракт скрыт фильтром: после «К списку» фокус в поле фильтра', async ({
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
  test(`S-8 удержание ${key} удаляет один контракт, новое нажатие - следующий`, async ({
    page,
  }) => {
    await openList(page, ['A', 'B', 'C', 'D']);
    await row(page, 'B').focus();
    await hold(page, key, 5);
    await expectRows(page, ['A', 'C', 'D']);
    await expect(row(page, 'C')).toBeFocused();
    await expect(byTestId(page, 'contracts-announcement')).toHaveCount(1);
    await page.keyboard.press(key);
    await expectRows(page, ['A', 'D']);
    await expect(row(page, 'D')).toBeFocused();
    // Два нажатия - два шага истории: удержание не добавило лишних.
    await page.keyboard.press('ControlOrMeta+z');
    await expectRows(page, ['A', 'C', 'D']);
    await page.keyboard.press('ControlOrMeta+z');
    await expectRows(page, ['A', 'B', 'C', 'D']);
  });
}

test('S-10 клавишу держат, пока фокус уходит с последней видимой строки в фильтр', async ({
  page,
}) => {
  await openList(page, ['Login', 'Logout', 'Users'], 'logi');
  await row(page, 'Login').focus();
  await hold(page, 'Backspace', 10);
  await expect(filter(page)).toBeFocused();
  // Образец: повторы дошли до поля и стёрли текст (G-8).
  await expect(filter(page)).toHaveValue('');
  await expectRows(page, ['Logout', 'Users']);
});
