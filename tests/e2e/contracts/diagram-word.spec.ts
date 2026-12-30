// The English interface calls a user's schema a diagram: texts built from the dictionaries, on screen.
// The Russian and Ukrainian wording and the placement of the longer labels are checked next to it.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { buttonNamed, contractsBlockText } from '@tests/e2e/shared/locators';
import {
  addPayments,
  enterAuth,
  exportVia,
  promised,
  put,
  reopenChat,
  setAutosave,
} from '@tests/fixtures/contracts/states';
import { tokenWorld } from '@tests/fixtures/contracts/two-files';
import { QUEUE_WORLD, clickEdge, enterContracts, openWorld } from './support/world';

const SMALLEST_WINDOW = { width: 960, height: 600 };

function worldPromising(count: number) {
  const world = promised();
  const edges = world.edges.map((edge) => (edge.id === 'e_web_auth' ? { ...edge, count } : edge));

  return { ...world, edges };
}

async function openForeignContracts(page: Page): Promise<void> {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

  await addPayments(page, 'schemas/payments.json');
  await reopenChat(page);
  await put(
    page,
    contractsPath,
    JSON.stringify({ formatVersion: 1, schemaId: 'sch_payments', edges: {} }),
  );
  await enterAuth(page);
}

/** The number of text lines of the label and whether it stands inside the window. */
function placement(label: Locator) {
  return label.evaluate((element) => {
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const tops = new Set<number>();

    while (walker.nextNode()) {
      range.selectNodeContents(walker.currentNode);

      for (const rect of range.getClientRects()) {
        tops.add(Math.round(rect.top));
      }
    }

    const { left, right } = element.getBoundingClientRect();

    return { lineCount: tops.size, isInside: left >= 0 && right <= window.innerWidth };
  });
}

/** Elements of the action row and the status bar that end past the window. */
function overflowing(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-actions] *, footer *')]
      .filter((element) => element.getBoundingClientRect().right > window.innerWidth)
      .map((element) => element.textContent),
  );
}

/** A row that wrapped is taller than its own minimal height. */
function heights(row: Locator) {
  return row.evaluate((element) => ({
    height: element.getBoundingClientRect().height,
    minHeight: Number.parseFloat(getComputedStyle(element).minHeight),
  }));
}

test.describe('English', () => {
  test.use({ locale: 'en-US' });

  for (const [count, start] of [
    [1, 'The diagram says its connections have 1 contract, but'],
    [2, 'The diagram says its connections have 2 contracts, but'],
  ] as const) {
    test(`a missing contracts file with "${count}" promised says "diagram"`, async ({ page }) => {
      await openWorld(page, worldPromising(count));

      await enterAuth(page);

      await expect(contractsBlockText(page)).toContainText(start);
    });
  }

  test('a diagram named "schema" keeps its name in the export error', async ({ page }) => {
    const world = { ...tokenWorld(), contracts: null, rawContracts: '{' };

    await openWorld(page, world, { schemaName: 'schema' });

    const { error } = await exportVia(page, 'currentDiagram');

    const message = String(error).trim();

    expect(message).toMatch(/^Export failed\. The contracts of “schema” could not be read:/);
    expect(message).toMatch(/Open this diagram's contracts to see why\.$/);
    expect(message).not.toMatch(/\{\{|“”/);
  });

  test('the longer labels fit on one line in the smallest window', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD, { viewport: SMALLEST_WINDOW });
    await setAutosave(page, { isOn: false });
    await byTestId(page, 'canvas-node').filter({ hasText: 'Analytics' }).click();
    await page.keyboard.press('ArrowRight');
    await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'dirty');

    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await enterContracts(page);

    await expect(byTestId(page, 'frame-status')).toContainText('List opened:');
    const chainHint = page.getByText('The chain view is read only.');

    await expect(chainHint).toBeVisible();
    const back = buttonNamed(page, 'Back to diagram').first();
    const hint = byTestId(page, 'esc-hint');

    await expect(hint).toHaveText('Esc — back to diagram');

    const statusBar = await heights(page.locator('footer'));

    const fitted = { lineCount: 1, isInside: true };

    expect(await placement(back)).toEqual(fitted);
    expect(await placement(hint)).toEqual(fitted);
    expect(await placement(chainHint)).toEqual(fitted);
    expect(await overflowing(page)).toEqual([]);
    expect(statusBar.height, 'the status bar is one row').toBe(statusBar.minHeight);
  });
});

for (const [language, locale, button, hint, title] of [
  ['ru', 'ru-RU', 'К схеме', 'Esc — к схеме', 'Файл контрактов принадлежит другой схеме'],
  ['uk', 'uk-UA', 'До схеми', 'Esc — до схеми', 'Файл контрактів належить іншій схемі'],
] as const) {
  test.describe(`language "${language}"`, () => {
    test.use({ locale });

    test('a foreign contracts file is described in the previous words', async ({ page }) => {
      await openForeignContracts(page);

      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await expect(buttonNamed(page, button).first()).toBeVisible();
      await expect(byTestId(page, 'esc-hint')).toHaveText(hint);
    });
  });
}
