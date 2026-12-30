import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator } from '@playwright/test';
import { THEMES, item, openGallery, tabTo } from './support';

// SSD-496: прокручиваемая область кода достижима с клавиатуры (WCAG 2.1.1), имеет роль и имя, axe чист.
const LABEL = 'CodeBlock / длинный / ограничение высоты';
const ACCESSIBLE_NAME = 'Response body';

/** Плавная прокрутка анимирована: ждём, пока scrollTop перестанет меняться (два чтения подряд равны). */
async function settledScrollTop(pre: Locator): Promise<number> {
  let previous = -1;

  await expect
    .poll(async () => {
      const current = await pre.evaluate((element) => element.scrollTop);
      const same = current === previous;

      previous = current;

      return same;
    })
    .toBe(true);

  return pre.evaluate((element) => element.scrollTop);
}

for (const theme of THEMES) {
  test.describe(`CodeBlock, прокрутка с клавиатуры, тема ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await openGallery(page, theme);
      await item(page, LABEL).scrollIntoViewIfNeeded();
    });

    test('Tab доходит до области с ролью region и именем; PageDown, ArrowDown, End прокручивают', async ({
      page,
    }) => {
      const block = item(page, LABEL);
      const pre = block.locator('pre');
      // Контроль: содержимое действительно длиннее окна, иначе прокрутка ничего не доказывает.
      const geo = await pre.evaluate((element) => ({
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      }));

      expect(geo.scrollHeight).toBeGreaterThan(geo.clientHeight);
      await expect(pre).toHaveAttribute('role', 'region');
      await expect(block.getByRole('region', { name: ACCESSIBLE_NAME })).toHaveCount(1);
      expect(await pre.evaluate((element) => element.tabIndex)).toBe(0);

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

    test('axe: scrollable-region-focusable и роль region без нарушений (с контролем)', async ({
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
      // Контроль: правило действительно отработало на этой области (оно в passes, а не пропущено).
      expect(result.passes.some((pass) => pass.id === 'scrollable-region-focusable')).toBe(true);
    });
  });
}
