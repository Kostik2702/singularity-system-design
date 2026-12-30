// Reading of contracts in the real browser: list, detail, chain, themes with axe and keyboard.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { rows } from '@tests/fixtures/contracts/two-files';
import { createHttpEntry } from '@/model/fixtures-contracts';
import {
  AUTH_WORLD,
  QUEUE_WORLD,
  clickEdge,
  enterContracts,
  openWorld,
  selectEdge,
  setTheme,
} from './support/world';
import { openAuth, rowTarget, contractsView } from './support/rows';

test.use({ locale: 'en-US' });

async function openChain(page: Page): Promise<void> {
  await openWorld(page, QUEUE_WORLD);
  await clickEdge(page, 'e_oq');
  await clickEdge(page, 'e_qb', 'Shift');
  await byTestId(page, 'contracts-entry').click();
  await expect(contractsView(page)).toBeVisible();
}

test.describe('список', () => {
  test('S-02.1 строки HTTP: название и «МЕТОД путь»; число в заголовке', async ({ page }) => {
    await openAuth(page);
    await expect(contractsView(page).getByTestId('contracts-count')).toHaveText('2 contracts');
    await expect(rows(page)).toHaveCount(2);
    await expect(rowTarget(page, 0)).toHaveAccessibleName('Login, POST /login');
    await expect(rowTarget(page, 1)).toHaveAccessibleName('GET /me, GET /me');
    // the query finds no row for a contract that does not exist; the rows above are its control
    await expect(page.getByRole('button', { name: 'DELETE /nothing' })).toHaveCount(0);
  });

  test('S-02.2 шапка выборки показывает стороны и роли', async ({ page }) => {
    await openAuth(page);
    const sides = byTestId(page, 'contracts-sides');

    await expect(sides).toContainText('Web App');
    await expect(sides).toContainText('Client · initiator');
    await expect(sides).toContainText('Auth Service');
    await expect(sides).toContainText('Service · provider');
  });

  test('S-02.4 пустое состояние связи без контрактов', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Auth Service', 'Billing');
    await enterContracts(page);
    await expect(byTestId(page, 'contracts-empty')).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add contract' })).toBeVisible();
  });

  test('S-02.5 отметка незаполненного контракта', async ({ page }) => {
    await openWorld(page, {
      ...AUTH_WORLD,
      contracts: {
        e_web_auth: [createHttpEntry('c1', { method: 'GET', path: '' }), createHttpEntry('c2')],
      },
    });
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await expect(rows(page).nth(0)).toContainText(/not filled in|Not filled/i);
    await expect(rows(page).nth(1)).not.toContainText(/not filled in/i);
  });

  test('S-02.6 длинное название не ломает строку', async ({ page }) => {
    const long = 'Очень длинное название контракта '.repeat(12);

    await openWorld(page, {
      ...AUTH_WORLD,
      contracts: { e_web_auth: [createHttpEntry('c1', { title: long })] },
    });
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    const rowBox = (await rows(page).first().boundingBox())!;
    const viewBox = (await contractsView(page).boundingBox())!;

    expect(rowBox.x + rowBox.width).toBeLessThanOrEqual(viewBox.x + viewBox.width + 1);
    await expect(rows(page).first().getByRole('button', { name: 'Delete contract' })).toBeVisible();
    const scroll = await contractsView(page).evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    );

    expect(scroll, 'горизонтальной прокрутки нет').toBeLessThanOrEqual(1);
  });
});

test.describe('деталь', () => {
  test('S-03.1 деталь в режиме чтения: заголовок, сигнатура, «Interaction»', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await expect(contractsView(page)).toHaveAttribute('data-level', 'detail');
    await expect(page.getByRole('heading', { name: 'Login', level: 2 })).toBeVisible();
    await expect(page.getByRole('article')).toContainText('POST /login');
    await expect(page.getByRole('heading', { name: 'Interaction', level: 3 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
  });

  test('S-03.3 пустые части не показываются (нет раздела Responses без ответов)', async ({
    page,
  }) => {
    await openAuth(page);
    await rowTarget(page, 1).click();
    await expect(page.getByRole('heading', { name: 'Responses' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Interaction', level: 3 })).toBeVisible();
  });

  test('S-03.4 Esc в детали возвращает к списку; Esc в списке — к схеме', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await page.keyboard.press('Escape');
    await expect(contractsView(page)).toHaveAttribute('data-level', 'list');
    await page.keyboard.press('Escape');
    await expect(contractsView(page)).toHaveCount(0);
    await expect(byTestId(page, 'canvas')).toBeVisible();
  });

  test('S-03.5 Esc в поле ввода не уводит из детали', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    const path = page.getByRole('textbox', { name: 'Path', exact: true });

    await path.focus();
    await page.keyboard.press('Escape');
    await expect(contractsView(page)).toHaveAttribute('data-level', 'detail');
  });

  test('S-03.6/S-03.7 переход к следующему контракту; на последнем «Next» недоступна', async ({
    page,
  }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await expect(page.getByRole('button', { name: 'Previous contract' })).toBeDisabled();
    await page.getByRole('button', { name: 'Next contract' }).click();
    await expect(page.getByRole('heading', { name: 'GET /me', level: 2 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next contract' })).toBeDisabled();
  });
});

test.describe('цепочка', () => {
  test('S-13.2 фильтрация общих сообщений: ровно 2, без чужих', async ({ page }) => {
    await openChain(page);
    await expect(rows(page)).toHaveCount(2);
    await expect(contractsView(page)).toContainText('OrderCreated @ orders');
    await expect(contractsView(page)).toContainText('RefundIssued @ refunds');

    for (const bad of ['StockReserved', 'Heartbeat', 'Inventory', 'Analytics']) {
      await expect(contractsView(page)).not.toContainText(bad);
    }
  });

  test('S-13.4 пустая цепочка и переходы к связям', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_iq');
    await clickEdge(page, 'e_qa', 'Shift');
    await byTestId(page, 'contracts-entry').click();
    await expect(contractsView(page)).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await expect(contractsView(page)).toContainText(/share no messages/i);
    await expect(page.getByRole('button', { name: /Inventory/ }).first()).toBeVisible();
  });

  test('S-13.5/S-13.6 цепочка только для чтения; переход к связи открывает деталь', async ({
    page,
  }) => {
    await openChain(page);
    await expect(page.getByRole('button', { name: 'Add contract' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete contract' })).toHaveCount(0);
    await rowTarget(page, 0).click();
    await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
    const open = page.getByRole('button', { name: /Open on connection Orders Queue — Billing/ });

    await expect(open).toBeVisible();
    await open.click();
    await expect(page.getByRole('navigation', { name: 'Contracts' })).toContainText(
      'Orders Queue → Billing · Async',
    );
    await expect(
      page.getByRole('heading', { name: 'OrderCreated @ orders', level: 2 }),
    ).toBeVisible();
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`тема ${scheme}`, () => {
    for (const level of ['list', 'detail'] as const) {
      test(`S-18.1 axe: ${level} в ${scheme} теме — 0 нарушений serious и critical`, async ({
        page,
      }) => {
        await openWorld(page, AUTH_WORLD);
        await setTheme(page, scheme);
        await selectEdge(page, 'Web App', 'Auth Service');
        await enterContracts(page);

        if (level === 'detail') {
          await rowTarget(page, 0).click();
        }

        await expect(contractsView(page)).toHaveAttribute('data-level', level);
        await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
        const result = await new AxeBuilder({ page }).analyze();
        const bad = result.violations.filter(
          (violation) => violation.impact === 'serious' || violation.impact === 'critical',
        );

        expect(
          bad.map(
            (violation) =>
              `${violation.impact} ${violation.id}: ${violation.nodes.map((node) => JSON.stringify(node.target)).join(';')}`,
          ),
        ).toEqual([]);
        expect(result.passes.length, 'контроль: axe проверил страницу').toBeGreaterThan(5);
      });
    }

    test(`S-18.2 смена темы на открытой детали (${scheme}): деталь остаётся`, async ({ page }) => {
      await openWorld(page, AUTH_WORLD);
      await setTheme(page, scheme);
      await selectEdge(page, 'Web App', 'Auth Service');
      await enterContracts(page);
      await rowTarget(page, 0).click();
      await setTheme(page, scheme === 'light' ? 'dark' : 'light');
      await expect(contractsView(page)).toHaveAttribute('data-level', 'detail');
      await expect(page.getByRole('heading', { name: 'Login', level: 2 })).toBeVisible();
    });
  });
}

test('S-18.3 технические значения не переводятся: метод и путь одинаковы в ru', async ({
  browser,
}) => {
  const context = await browser.newContext({ locale: 'ru-RU' });
  const page = await context.newPage();

  await openAuth(page);
  await expect(rowTarget(page, 0)).toHaveAccessibleName(/POST \/login/);
  await context.close();
});

test.describe('клавиатура', () => {
  test('S-19.1 путь без мыши: вход, строка, деталь, Esc, Esc', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await byTestId(page, 'contracts-entry').focus();
    await page.keyboard.press('Enter');
    await expect(contractsView(page)).toHaveAttribute('data-level', 'list');
    await rowTarget(page, 0).focus();
    await page.keyboard.press('Enter');
    await expect(contractsView(page)).toHaveAttribute('data-level', 'detail');
    await page.keyboard.press('Escape');
    await expect(contractsView(page)).toHaveAttribute('data-level', 'list');
    await page.keyboard.press('Escape');
    await expect(contractsView(page)).toHaveCount(0);
    await expect(byTestId(page, 'contracts-entry')).toBeFocused();
  });

  test('S-19.4 доступное имя строки включает название и сигнатуру', async ({ page }) => {
    await openAuth(page);
    await expect(page.getByRole('button', { name: 'Login, POST /login' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Nope, POST /nope' })).toHaveCount(0);
  });
});
