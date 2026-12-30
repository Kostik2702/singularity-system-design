import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator } from '@playwright/test';
import { THEMES, item, openGallery, tabTo } from './support';

const LABEL = 'CodeBlock / длинный / ограничение высоты';
const ACCESSIBLE_NAME = 'Response body';

/** Smooth scrolling is animated: two equal reads in a row mean it has stopped. */
async function settledScrollTop(pre: Locator): Promise<number> {
  let previous = -1;

  await expect
    .poll(async () => {
      const current = await pre.evaluate((element) => element.scrollTop);
      const isSame = current === previous;

      previous = current;

      return isSame;
    })
    .toBe(true);

  return pre.evaluate((element) => element.scrollTop);
}

async function expectNamedRegion(block: Locator): Promise<void> {
  const pre = block.locator('pre');

  await expect(pre).toHaveAttribute('role', 'region');
  await expect(block.getByRole('region', { name: ACCESSIBLE_NAME })).toHaveCount(1);
  expect(await pre.evaluate((element) => element.tabIndex)).toBe(0);
}

for (const theme of THEMES) {
  test.describe(`CodeBlock, keyboard scrolling, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await openGallery(page, theme);
      await item(page, LABEL).scrollIntoViewIfNeeded();
    });

    test('Tab reaches the named area with role region; PageDown, ArrowDown, End scroll it', async ({
      page,
    }) => {
      const block = item(page, LABEL);
      const pre = block.locator('pre');
      // Without overflow the scrolling below would prove nothing.
      const geo = await pre.evaluate((element) => ({
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      }));

      expect(geo.scrollHeight).toBeGreaterThan(geo.clientHeight);
      await expectNamedRegion(block);

      await tabTo(page, pre, { from: block.getByRole('button', { name: 'Copy' }) });
      await expect(pre).toBeFocused();
      expect(await pre.evaluate((element) => element.scrollTop)).toBe(0);

      await page.keyboard.press('PageDown');
      const afterPage = await settledScrollTop(pre);

      expect(afterPage).toBeGreaterThan(0);

      await page.keyboard.press('ArrowDown');
      await expect
        .poll(() => pre.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(afterPage);
      const afterArrow = await settledScrollTop(pre);

      expect(afterArrow).toBeGreaterThan(afterPage);

      await page.keyboard.press('End');
      const max = geo.scrollHeight - geo.clientHeight;

      await expect
        .poll(() => pre.evaluate((element) => element.scrollTop))
        .toBeGreaterThanOrEqual(max - 1);
      expect(await settledScrollTop(pre)).toBeGreaterThan(afterArrow);
    });

    test('axe: scrollable-region-focusable and role region have no violations (with a control)', async ({
      page,
    }) => {
      const result = await new AxeBuilder({ page })
        .include(`[data-gallery-item="${LABEL}"]`)
        .analyze();
      const bad = result.violations.filter((violation) =>
        [
          'scrollable-region-focusable',
          'aria-allowed-role',
          'aria-allowed-attr',
          'aria-prohibited-attr',
          'landmark-unique',
          'region',
        ].includes(violation.id),
      );

      expect(
        bad.map((violation) => `${violation.id}:${violation.nodes.map((node) => node.target)}`),
      ).toEqual([]);
      // A rule that was skipped would be clean too, so it must be among the passed ones.
      expect(result.passes.some((pass) => pass.id === 'scrollable-region-focusable')).toBe(true);
    });
  });
}
