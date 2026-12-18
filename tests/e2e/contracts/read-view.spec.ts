// SSD-478 CT-T5, группа «чтение»: S-02.*, S-03.* (список и деталь), S-13.2, S-13.4…S-13.6 (цепочка), S-18.* (темы, axe), S-19.* (клавиатура).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { tid } from '../editor/support';
import {
  AUTH_WORLD,
  QUEUE_WORLD,
  clickEdge,
  enterContracts,
  http,
  openWorld,
  selectEdge,
  setTheme,
} from './support/world';

test.use({ locale: 'en-US' });

const rows = (page: Page) => tid(page, 'contract-row');
const rowTarget = (page: Page, i: number) => rows(page).nth(i).locator('[data-row-key]');
const view = (page: Page) => tid(page, 'contracts-view');

async function openAuth(page: Page): Promise<void> {
  await openWorld(page, AUTH_WORLD);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
}
async function openChain(page: Page): Promise<void> {
  await openWorld(page, QUEUE_WORLD);
  await clickEdge(page, 'e_oq');
  await clickEdge(page, 'e_qb', 'Shift');
  await tid(page, 'contracts-entry').click();
  await expect(view(page)).toBeVisible();
}

test.describe('список', () => {
  test('S-02.1 строки HTTP: название и «МЕТОД путь»; число в заголовке', async ({ page }) => {
    await openAuth(page);
    await expect(view(page).getByTestId('contracts-count')).toHaveText('2 contracts');
    await expect(rows(page)).toHaveCount(2);
    await expect(rowTarget(page, 0)).toHaveAccessibleName('Login, POST /login');
    await expect(rowTarget(page, 1)).toHaveAccessibleName('GET /me');
    // негатив: строки нет для несуществующего контракта (с контролем выше)
    await expect(page.getByRole('button', { name: 'DELETE /nothing' })).toHaveCount(0);
  });

  test('S-02.2 шапка выборки показывает стороны и роли', async ({ page }) => {
    await openAuth(page);
    const sides = tid(page, 'contracts-sides');
    await expect(sides).toContainText('Web App');
    await expect(sides).toContainText('Client · initiator');
    await expect(sides).toContainText('Auth Service');
    await expect(sides).toContainText('Service · provider');
  });

  test('S-02.4 пустое состояние связи без контрактов', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Auth Service', 'Billing');
    await enterContracts(page);
    await expect(tid(page, 'contracts-empty')).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add contract' })).toBeVisible();
  });

  test('S-02.5 отметка незаполненного контракта', async ({ page }) => {
    await openWorld(page, {
      ...AUTH_WORLD,
      contracts: { e_web_auth: [http('c1', { method: 'GET', path: '' }), http('c2')] },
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
      contracts: { e_web_auth: [http('c1', { title: long })] },
    });
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    const rowBox = (await rows(page).first().boundingBox())!;
    const viewBox = (await view(page).boundingBox())!;
    expect(rowBox.x + rowBox.width).toBeLessThanOrEqual(viewBox.x + viewBox.width + 1);
    await expect(rows(page).first().getByRole('button', { name: 'Delete contract' })).toBeVisible();
    const scroll = await view(page).evaluate((e) => e.scrollWidth - e.clientWidth);
    expect(scroll, 'горизонтальной прокрутки нет').toBeLessThanOrEqual(1);
  });
});

test.describe('деталь', () => {
  test('S-03.1 деталь в режиме чтения: заголовок, сигнатура, «Interaction»', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await expect(view(page)).toHaveAttribute('data-level', 'detail');
    await expect(page.getByRole('heading', { name: 'Login', level: 2 })).toBeVisible();
    await expect(page.getByRole('article')).toContainText('POST /login');
    await expect(page.getByRole('heading', { name: 'Interaction', level: 3 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0); // чтение: полей ввода нет
  });

  test('S-03.3 пустые части не показываются (нет раздела Responses без ответов)', async ({
    page,
  }) => {
    await openAuth(page);
    await rowTarget(page, 1).click();
    await expect(page.getByRole('heading', { name: 'Responses' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Interaction', level: 3 })).toBeVisible(); // контроль
  });

  test('S-03.4 Esc в детали возвращает к списку; Esc в списке — к схеме', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveAttribute('data-level', 'list');
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveCount(0);
    await expect(tid(page, 'canvas')).toBeVisible();
  });

  test('S-03.5 Esc в поле ввода не уводит из детали', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    const path = page.getByRole('textbox', { name: 'Path', exact: true });
    await path.focus();
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveAttribute('data-level', 'detail');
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
    await expect(view(page)).toContainText('OrderCreated @ orders');
    await expect(view(page)).toContainText('RefundIssued @ refunds');
    for (const bad of ['StockReserved', 'Heartbeat', 'Inventory', 'Analytics'])
      await expect(view(page)).not.toContainText(bad);
  });

  test('S-13.4 пустая цепочка и переходы к связям', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_iq');
    await clickEdge(page, 'e_qa', 'Shift');
    await tid(page, 'contracts-entry').click();
    await expect(view(page)).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await expect(view(page)).toContainText(/share no messages/i);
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
        // НАХОДКА SSD-478 F1 (S3): axe serious label-content-name-mismatch на кнопках строк списка (aria-label
        // «Login, POST /login» не содержит видимого текста как есть). Пока не исправлено — ожидаемо красный.
        test.fail(
          level === 'list',
          'SSD-478 F1, SSD-556: label-content-name-mismatch на строках списка (владелец решает формат имени)',
        );
        await openWorld(page, AUTH_WORLD);
        await setTheme(page, scheme);
        await selectEdge(page, 'Web App', 'Auth Service');
        await enterContracts(page);
        if (level === 'detail') await rowTarget(page, 0).click();
        await expect(view(page)).toHaveAttribute('data-level', level);
        await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
        const res = await new AxeBuilder({ page }).analyze();
        const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        expect(
          bad.map(
            (v) => `${v.impact} ${v.id}: ${v.nodes.map((n) => JSON.stringify(n.target)).join(';')}`,
          ),
        ).toEqual([]);
        expect(res.passes.length, 'контроль: axe проверил страницу').toBeGreaterThan(5);
      });
    }

    test(`S-18.2 смена темы на открытой детали (${scheme}): деталь остаётся`, async ({ page }) => {
      await openWorld(page, AUTH_WORLD);
      await setTheme(page, scheme);
      await selectEdge(page, 'Web App', 'Auth Service');
      await enterContracts(page);
      await rowTarget(page, 0).click();
      await setTheme(page, scheme === 'light' ? 'dark' : 'light');
      await expect(view(page)).toHaveAttribute('data-level', 'detail');
      await expect(page.getByRole('heading', { name: 'Login', level: 2 })).toBeVisible();
    });
  });
}

test('S-18.3 технические значения не переводятся: метод и путь одинаковы в ru', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ locale: 'ru-RU' });
  const page = await ctx.newPage();
  await openAuth(page);
  await expect(rowTarget(page, 0)).toHaveAccessibleName(/POST \/login/);
  await ctx.close();
});

test.describe('клавиатура', () => {
  test('S-19.1 путь без мыши: вход, строка, деталь, Esc, Esc', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await tid(page, 'contracts-entry').focus();
    await page.keyboard.press('Enter');
    await expect(view(page)).toHaveAttribute('data-level', 'list');
    await rowTarget(page, 0).focus();
    await page.keyboard.press('Enter');
    await expect(view(page)).toHaveAttribute('data-level', 'detail');
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveAttribute('data-level', 'list');
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveCount(0);
    await expect(tid(page, 'contracts-entry')).toBeFocused(); // FR-121: фокус на кнопке входа
  });

  test('S-19.4 доступное имя строки включает название и сигнатуру', async ({ page }) => {
    await openAuth(page);
    await expect(page.getByRole('button', { name: 'Login, POST /login' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Nope, POST /nope' })).toHaveCount(0);
  });
});
