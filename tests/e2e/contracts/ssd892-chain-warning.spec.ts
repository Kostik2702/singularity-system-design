// The warning stands in the empty chain, under its explanation.
import { expect, test, type Page } from '@playwright/test';
import { box, editor, saved } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import { clickEdge, openWorld, setTheme, type World } from './support/world';

test.use({ locale: 'en-US', viewport: { width: 1280, height: 800 } });

function messageContract(id: string, direction: string, description: string) {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction,
    description,
  };
}

const WORLD: World = {
  nodes: [
    { id: 'n_o', type: 'service', name: 'Orders', x: 60, y: 80 },
    { id: 'n_q', type: 'queue', name: 'order-events', x: 380, y: 80 },
    { id: 'n_b', type: 'service', name: 'Billing', x: 700, y: 80 },
  ],
  edges: [
    { id: 'e_oq', type: 'async', from: 'n_o', to: 'n_q' },
    { id: 'e_qb', type: 'async', from: 'n_q', to: 'n_b' },
  ],
  contracts: {
    e_oq: [messageContract('m1', 'forward', 'first text')],
    e_qb: [messageContract('m2', 'backward', 'second text')],
  },
};
const WARN = '1 message matches by name but is described differently';

function openers(page: Page) {
  return page.getByRole('button', { name: /^(Contracts|Open on connection) / });
}

function warning(page: Page) {
  return byTestId(page, 'contracts-chain-conflicts');
}

async function openChain(page: Page) {
  await clickEdge(page, 'e_oq');
  await clickEdge(page, 'e_qb', 'Shift');
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-empty')).toBeVisible();
}

/** The boxes of the empty chain and of its warning, and what the page overflows by. */
function measureWarning(page: Page) {
  return page.evaluate(() => {
    const empty = document.querySelector('[data-testid=contracts-empty]') as HTMLElement;
    const notice = document
      .querySelector('[data-testid=contracts-chain-conflicts]')!
      .closest('.border') as HTMLElement;
    const rectOf = (element: Element) => {
      const bounds = element.getBoundingClientRect();

      return {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      };
    };

    const view = document.querySelector('[data-testid=contracts-view]')!;

    return {
      view: rectOf(view),
      empty: rectOf(empty),
      text: rectOf(empty.querySelector('p')!),
      notice: rectOf(notice),
      buttons: [...notice.querySelectorAll('button')].map(rectOf),
      span: rectOf(notice.querySelector('span')!),
      border: getComputedStyle(notice).borderColor,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`layout of the warning, ${theme}`, async ({ page }) => {
    const logs: string[] = [];

    page.on('console', (message) => message.type() === 'error' && logs.push(message.text()));
    page.on('pageerror', (error) => logs.push(error.message));
    await openWorld(page, WORLD);
    await setTheme(page, theme);
    await openChain(page);
    await expect(warning(page)).toContainText(WARN);
    const geometry = await measureWarning(page);

    // Under the explanation, a sibling of the empty block, over its whole width, no horizontal overflow.
    expect(geometry.notice.y).toBeGreaterThanOrEqual(geometry.empty.y + geometry.empty.height);
    expect(Math.abs(geometry.notice.x - geometry.empty.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.notice.width - geometry.empty.width)).toBeLessThanOrEqual(1);
    expect(geometry.overflow).toBe(0);

    for (const button of geometry.buttons) {
      expect(button.x).toBeGreaterThanOrEqual(geometry.notice.x);
      expect(button.x + button.width).toBeLessThanOrEqual(
        geometry.notice.x + geometry.notice.width,
      );
    }

    expect(logs).toEqual([]);
  });
}

test('S-1 focus and Tab, S-7 the warning goes away once the descriptions match', async ({
  page,
}) => {
  await openWorld(page, WORLD);
  await openChain(page);
  await expect(warning(page)).toContainText(WARN);
  await expect(byTestId(page, 'contracts-empty').getByRole('heading')).toBeFocused();
  await expect(openers(page)).toHaveCount(2);
  await expect(warning(page).getByRole('button')).toHaveCount(2);
  await page.keyboard.press('Tab');
  await expect(openers(page).nth(0)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(openers(page).nth(1)).toBeFocused();
  await page.getByRole('button', { name: 'Contracts order-events — Billing', exact: true }).click();
  await page.locator('[data-row-key="e_qb/m2"]').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await box(editor(page), 'Behavior').fill('first text');
  await saved(page);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Back to list', exact: true }).click();
  await page.getByRole('button', { name: 'Back to schema', exact: true }).first().click();
  await openChain(page);
  await expect(warning(page)).toHaveCount(0);
  await expect(openers(page)).toHaveCount(2);
  await expect(
    byTestId(page, 'contracts-empty').getByRole('button', { name: /^Contracts / }),
  ).toHaveCount(2);
});
