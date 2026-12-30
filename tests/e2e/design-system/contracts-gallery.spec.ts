// SSD-466 CT-T1: new and extended gallery components of CT-04 (Tag, DataTable, CodeBlock, Sequence, Notice,
// Input/Select hideLabel, ListItem auto, --color-warning) in both themes (NFR-13 axe and contrast, NFR-16).
// Inventory and expectations are written by hand from ux.md section 6 and the CT-04 criteria.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { THEMES, describeViolations, itemsOf, openGallery } from './support';

const NEW: Record<string, number> = { Tag: 5, DataTable: 2, CodeBlock: 3, Sequence: 4, Notice: 13 };
const TONES = ['danger', 'warning', 'info', 'neutral'];
const KINDS = ['bar', 'inline', 'panel'];

for (const theme of THEMES) {
  test.describe(`галерея контрактов, тема ${theme}`, () => {
    test('инвентарь: каждый новый пример на месте и виден', async ({ page }) => {
      await openGallery(page, theme);

      for (const [component, count] of Object.entries(NEW)) {
        const items = itemsOf(page, component);

        expect(await items.count(), component).toBe(count);

        for (let i = 0; i < count; i++) {
          await expect(items.nth(i)).toBeVisible();
        }
      }

      for (const tone of TONES) {
        for (const kind of KINDS) {
          await expect(
            page.locator(`[data-gallery-item="Notice / ${tone} / ${kind}"]`),
          ).toBeVisible();
        }
      }

      // SSD-835: the bar with a button, the button before the cross
      const bar = page.locator('[data-gallery-item="Notice / warning / bar with a button"]');

      await expect(bar.getByRole('status')).toBeVisible();
      expect(
        await bar
          .getByRole('button')
          .evaluateAll((all) =>
            all.map((one) => one.getAttribute('aria-label') ?? one.textContent),
          ),
      ).toEqual(['Save diagram', 'Dismiss']);

      for (const label of [
        'Input / hideLabel',
        'Select / hideLabel',
        'ListItem / auto / selected',
      ]) {
        await expect(page.locator(`[data-gallery-item="${label}"]`)).toBeVisible();
      }

      await expect(page.locator('[data-gallery-item="Color / --color-warning"]')).toBeVisible();
      // control: a component that is not in the gallery finds nothing with the same query
      expect(await itemsOf(page, 'NoSuchComponent').count()).toBe(0);
    });

    test('axe: новые и расширенные примеры, нет serious/critical; контраст текста проверялся', async ({
      page,
    }) => {
      await openGallery(page, theme);
      const selectors = [...Object.keys(NEW), 'Input', 'Select', 'ListItem', 'Color'].map(
        (component) => `[data-gallery-item^="${component} / "]`,
      );
      let builder = new AxeBuilder({ page });

      for (const selector of selectors) {
        builder = builder.include(selector);
      }

      const results = await builder.analyze();
      const blocking = results.violations.filter(
        (violation) => violation.impact === 'serious' || violation.impact === 'critical',
      );

      expect(blocking.length, describeViolations(blocking)).toBe(0);
      const contrast = [...results.passes, ...results.violations].find(
        (violation) => violation.id === 'color-contrast',
      );

      expect(contrast?.nodes.length ?? 0).toBeGreaterThan(30);
    });

    test('контроль: тот же узкий axe краснеет на плохом контрасте внутри примера Tag', async ({
      page,
    }) => {
      await openGallery(page, theme);
      await itemsOf(page, 'Tag')
        .first()
        .evaluate((host) => {
          const element = document.createElement('p');

          element.textContent = 'low contrast';
          element.style.cssText = 'color:#999;background:#aaa';
          host.append(element);
        });
      const results = await new AxeBuilder({ page })
        .include('[data-gallery-item^="Tag / "]')
        .analyze();

      expect(results.violations.map((violation) => violation.id)).toContain('color-contrast');
    });

    test('Notice по ux.md §6: значок по тону (warning, warning, info, без значка); role у полосы: alert у danger, status у остальных', async ({
      page,
    }) => {
      await openGallery(page, theme);
      const svg = async (tone: string) => {
        const locator = page.locator(`[data-gallery-item="Notice / ${tone} / inline"] svg`);

        return (await locator.count()) === 0
          ? null
          : await locator.first().evaluate((element) => element.innerHTML);
      };

      const icons = Object.fromEntries(
        await Promise.all(TONES.map(async (tone) => [tone, await svg(tone)])),
      );

      expect(icons.danger).not.toBeNull();
      expect(icons.warning).toBe(icons.danger); // both use the `warning` icon
      expect(icons.info).not.toBeNull();
      expect(icons.info).not.toBe(icons.warning); // control: the comparison can tell two icons apart
      expect(icons.neutral).toBeNull();

      for (const tone of TONES) {
        const bar = page.locator(`[data-gallery-item="Notice / ${tone} / bar"]`);

        await expect(
          bar.locator(tone === 'danger' ? '[role="alert"]' : '[role="status"]').first(),
          tone,
        ).toBeVisible();
        await expect(
          bar.locator(tone === 'danger' ? '[role="status"]' : '[role="alert"]'),
          tone,
        ).toHaveCount(0);
      }
    });
  });
}

test('NFR-16: каждый новый компонент выглядит по-разному в двух темах (тема действительно применяется)', async ({
  page,
}) => {
  const look = async (theme: 'dark' | 'light') => {
    await openGallery(page, theme);
    const out: Record<string, string> = {};

    for (const component of Object.keys(NEW)) {
      out[component] = await itemsOf(page, component)
        .first()
        .evaluate((element) => {
          const inner = element.querySelector('figcaption + *') ?? element;
          const style = getComputedStyle(inner);
          const innerStyle = getComputedStyle(inner.querySelector('*') ?? inner);

          return [
            style.backgroundColor,
            style.borderTopColor,
            style.color,
            innerStyle.backgroundColor,
            innerStyle.color,
          ].join('|');
        });
    }

    return out;
  };

  const dark = await look('dark');
  const light = await look('light');

  for (const component of Object.keys(NEW)) {
    expect(dark[component], component).not.toBe(light[component]);
  }
});

test('CodeBlock: «Копировать» кладёт в буфер ровно показанный пример; без кнопки примера кнопки нет', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openGallery(page, 'dark');
  const withButton = page.locator('[data-gallery-item="CodeBlock / с меткой и копированием"]');
  const without = page.locator('[data-gallery-item="CodeBlock / без метки и кнопки"]');

  expect(await without.getByRole('button').count()).toBe(0);
  expect(await withButton.getByRole('button').count()).toBe(1); // control for the line above
  const shown = (await withButton.locator('pre').textContent()) ?? '';

  expect(shown.length).toBeGreaterThan(0);

  await page.evaluate(() => navigator.clipboard.writeText('sentinel-before-copy'));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('sentinel-before-copy');
  await withButton.getByRole('button').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(shown);
  // repeat: the same text again, and the shown text did not change
  await page.evaluate(() => navigator.clipboard.writeText('sentinel-2'));
  await withButton.getByRole('button').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(shown);
  expect((await withButton.locator('pre').textContent()) ?? '').toBe(shown);
});

test('CodeBlock: область кода фокусируется, высота ограничена и текст прокручивается', async ({
  page,
}) => {
  await openGallery(page, 'dark');
  const long = page.locator('[data-gallery-item="CodeBlock / длинный / ограничение высоты"] pre');

  await expect(long).toHaveAttribute('tabindex', '0');
  const { client, scroll } = await long.evaluate((element) => ({
    client: element.clientHeight,
    scroll: element.scrollHeight,
  }));

  expect(scroll).toBeGreaterThan(client); // really clipped, so the scroll is needed
  expect(await long.evaluate((element) => getComputedStyle(element).overflowY)).toMatch(
    /auto|scroll/,
  );
});
