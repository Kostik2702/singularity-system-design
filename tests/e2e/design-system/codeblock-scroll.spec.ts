import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator } from '@playwright/test';
import { THEMES, item, openGallery, tabTo } from './support';

// SSD-496: прокручиваемая область кода достижима с клавиатуры (WCAG 2.1.1), имеет роль и имя, axe чист.
const LABEL = 'CodeBlock / длинный / ограничение высоты';
const ACCESSIBLE_NAME = 'Response body';

/** Плавная прокрутка анимирована: ждём, пока scrollTop перестанет меняться (два чтения подряд равны). */
async function settledScrollTop(pre: Locator): Promise<number> {
  let prev = -1;

  await expect
    .poll(async () => {
      const cur = await pre.evaluate((n) => n.scrollTop);
      const same = cur === prev;

      prev = cur;

      return same;
    })
    .toBe(true);

  return pre.evaluate((n) => n.scrollTop);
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
      const geo = await pre.evaluate((n) => ({ sh: n.scrollHeight, ch: n.clientHeight }));

      expect(geo.sh).toBeGreaterThan(geo.ch);
      await expect(pre).toHaveAttribute('role', 'region');
      await expect(block.getByRole('region', { name: ACCESSIBLE_NAME })).toHaveCount(1);
      expect(await pre.evaluate((n) => n.tabIndex)).toBe(0);

      await tabTo(page, pre, { from: block.getByRole('button', { name: 'Copy' }) });
      await expect(pre).toBeFocused();
      expect(await pre.evaluate((n) => n.scrollTop)).toBe(0);

      await page.keyboard.press('PageDown');
      const afterPage = await settledScrollTop(pre);

      expect(afterPage).toBeGreaterThan(0);

      await page.keyboard.press('ArrowDown');
      await expect.poll(() => pre.evaluate((n) => n.scrollTop)).toBeGreaterThan(afterPage);
      const afterArrow = await settledScrollTop(pre);

      expect(afterArrow).toBeGreaterThan(afterPage);

      await page.keyboard.press('End');
      const max = geo.sh - geo.ch;

      await expect.poll(() => pre.evaluate((n) => n.scrollTop)).toBeGreaterThanOrEqual(max - 1);
      expect(await settledScrollTop(pre)).toBeGreaterThan(afterArrow);
    });

    test('axe: scrollable-region-focusable и роль region без нарушений (с контролем)', async ({
      page,
    }) => {
      const res = await new AxeBuilder({ page })
        .include(`[data-gallery-item="${LABEL}"]`)
        .analyze();
      const bad = res.violations.filter((v) =>
        [
          'scrollable-region-focusable',
          'aria-allowed-role',
          'aria-allowed-attr',
          'aria-prohibited-attr',
          'landmark-unique',
          'region',
        ].includes(v.id),
      );

      expect(bad.map((v) => `${v.id}:${v.nodes.map((n) => n.target)}`)).toEqual([]);
      // Контроль: правило действительно отработало на этой области (оно в passes, а не пропущено).
      expect(res.passes.some((r) => r.id === 'scrollable-region-focusable')).toBe(true);
    });
  });
}
