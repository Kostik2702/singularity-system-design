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

test.describe('list', () => {
  test('HTTP rows: the title and "METHOD path"; the count in the heading', async ({ page }) => {
    await openAuth(page);
    await expect(contractsView(page).getByTestId('contracts-count')).toHaveText('2 contracts');
    await expect(rows(page)).toHaveCount(2);
    await expect(rowTarget(page, 0)).toHaveAccessibleName('Login, POST /login');
    await expect(rowTarget(page, 1)).toHaveAccessibleName('GET /me, GET /me');
    // The query finds no row for a contract that does not exist; the rows above are its control
    await expect(page.getByRole('button', { name: 'DELETE /nothing' })).toHaveCount(0);
  });

  test('the selection header shows the sides and roles', async ({ page }) => {
    await openAuth(page);
    const sides = byTestId(page, 'contracts-sides');

    await expect(sides).toContainText('Web App');
    await expect(sides).toContainText('Client · initiator');
    await expect(sides).toContainText('Auth Service');
    await expect(sides).toContainText('Service · provider');
  });

  test('empty state of an edge without contracts', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Auth Service', 'Billing');
    await enterContracts(page);
    await expect(byTestId(page, 'contracts-empty')).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add contract' })).toBeVisible();
  });

  test('mark of an incomplete contract', async ({ page }) => {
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

  test('a long title does not break the row', async ({ page }) => {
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

    expect(scroll, 'there is no horizontal scrolling').toBeLessThanOrEqual(1);
  });
});

test.describe('detail', () => {
  test('detail in read mode: title, signature, "Interaction"', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await expect(contractsView(page)).toHaveAttribute('data-level', 'detail');
    await expect(page.getByRole('heading', { name: 'Login', level: 2 })).toBeVisible();
    await expect(page.getByRole('article')).toContainText('POST /login');
    await expect(page.getByRole('heading', { name: 'Interaction', level: 3 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
  });

  test('empty parts are not shown (no Responses section without responses)', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 1).click();
    await expect(page.getByRole('heading', { name: 'Responses' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Interaction', level: 3 })).toBeVisible();
  });

  test('Esc in the detail returns to the list; Esc in the list, to the schema', async ({
    page,
  }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await page.keyboard.press('Escape');
    await expect(contractsView(page)).toHaveAttribute('data-level', 'list');
    await page.keyboard.press('Escape');
    await expect(contractsView(page)).toHaveCount(0);
    await expect(byTestId(page, 'canvas')).toBeVisible();
  });

  test('Esc in an input field does not leave the detail', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await page.getByRole('button', { name: 'Edit' }).click();
    const path = page.getByRole('textbox', { name: 'Path', exact: true });

    await path.focus();
    await page.keyboard.press('Escape');
    await expect(contractsView(page)).toHaveAttribute('data-level', 'detail');
  });

  test('moving to the next contract; on the last one "Next" is unavailable', async ({ page }) => {
    await openAuth(page);
    await rowTarget(page, 0).click();
    await expect(page.getByRole('button', { name: 'Previous contract' })).toBeDisabled();
    await page.getByRole('button', { name: 'Next contract' }).click();
    await expect(page.getByRole('heading', { name: 'GET /me', level: 2 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next contract' })).toBeDisabled();
  });
});

test.describe('chain', () => {
  test('filtering shared messages: exactly 2, no foreign ones', async ({ page }) => {
    await openChain(page);
    await expect(rows(page)).toHaveCount(2);
    await expect(contractsView(page)).toContainText('OrderCreated @ orders');
    await expect(contractsView(page)).toContainText('RefundIssued @ refunds');

    for (const bad of ['StockReserved', 'Heartbeat', 'Inventory', 'Analytics']) {
      await expect(contractsView(page)).not.toContainText(bad);
    }
  });

  test('an empty chain and the links to edges', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_iq');
    await clickEdge(page, 'e_qa', 'Shift');
    await byTestId(page, 'contracts-entry').click();
    await expect(contractsView(page)).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await expect(contractsView(page)).toContainText(/share no messages/i);
    await expect(page.getByRole('button', { name: /Inventory/ }).first()).toBeVisible();
  });

  test('a chain is read-only; going to an edge opens the detail', async ({ page }) => {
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
  test.describe(`${scheme} theme`, () => {
    for (const level of ['list', 'detail'] as const) {
      test(`axe: ${level} in the ${scheme} theme: 0 serious and critical violations`, async ({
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
        expect(result.passes.length, 'control: axe checked the page').toBeGreaterThan(5);
      });
    }

    test(`switching the theme on an open detail (${scheme}): the detail stays`, async ({
      page,
    }) => {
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

test('technical values are not translated: method and path are the same in ru', async ({
  browser,
}) => {
  const context = await browser.newContext({ locale: 'ru-RU' });
  const page = await context.newPage();

  await openAuth(page);
  await expect(rowTarget(page, 0)).toHaveAccessibleName(/POST \/login/);
  await context.close();
});

test.describe('keyboard', () => {
  test('a mouse-free path: entry, row, detail, Esc, Esc', async ({ page }) => {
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

  test("the row's accessible name includes the title and signature", async ({ page }) => {
    await openAuth(page);
    await expect(page.getByRole('button', { name: 'Login, POST /login' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Nope, POST /nope' })).toHaveCount(0);
  });
});
