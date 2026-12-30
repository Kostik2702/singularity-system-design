/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { ThemeChoice } from '@tests/e2e/shared/types';

export const THEMES: readonly ThemeChoice[] = ['dark', 'light'];

/** Written by hand: a component missing from the gallery must fail the tests. */
export const COMPONENTS = [
  'Button',
  'IconButton',
  'Icon',
  'Input',
  'Select',
  'Textarea',
  'Switch',
  'SegmentedControl',
  'RadioCard',
  'ListItem',
  'Dialog',
  'Tooltip',
  'Typography',
  'Color',
  'Tag',
  'DataTable',
  'CodeBlock',
  'Sequence',
  'Notice',
] as const;

/** The « / » keeps Icon from matching IconButton. */
export function itemsOf(page: Page, component: string): Locator {
  return page.locator(`[data-gallery-item^="${component} / "]`);
}

export function item(page: Page, label: string): Locator {
  return page.locator(`[data-gallery-item="${label}"]`);
}

/** The theme is switched with the gallery's own button, as a user does it. */
export async function openGallery(page: Page, theme: ThemeChoice): Promise<void> {
  await page.goto('/?gallery');
  await expect(page.locator('[data-gallery-item]').first()).toBeVisible();
  const switcher = page.getByTestId('gallery-theme');
  // The gallery does not set data-theme by itself, and choosing the chosen value raises no event, so it goes there and
  // back.
  const other: ThemeChoice = theme === 'dark' ? 'light' : 'dark';

  await switcher.getByRole('radio', { name: other }).click();
  await switcher.getByRole('radio', { name: theme }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

const harnessUrl = `/@fs${fileURLToPath(new URL('./live-harness.js', import.meta.url))}`;

export async function openLive(page: Page, theme: ThemeChoice): Promise<void> {
  await openGallery(page, theme);

  await page.evaluate(async (url) => {
    const importedModule = await import(/* @vite-ignore */ url);

    document.body.replaceChildren();
    const container = document.createElement('div');

    document.body.append(container);
    importedModule.mountLive(container);
  }, harnessUrl);

  await expect(page.getByTestId('live')).toBeVisible();
}

/** Only serious and critical violations fail a test; the rest are returned for the report. */
export async function axeScan(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );

  return { results, blocking };
}

export function describeViolations(
  violations: { id: string; impact?: string | null; nodes: { target: unknown }[] }[],
): string {
  return violations
    .map(
      (violation) =>
        `${violation.impact} ${violation.id}: ${violation.nodes.map((node) => JSON.stringify(node.target)).join(' ; ')}`,
    )
    .join('\n');
}

export async function focusLook(element: Locator): Promise<string> {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);

    return [
      `outline:${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} off ${style.outlineOffset}`,
      `shadow:${style.boxShadow}`,
      `border:${style.borderTopColor}`,
      `bg:${style.backgroundColor}`,
    ].join(' | ');
  });
}

export async function hasFocusIndicator(element: Locator): Promise<boolean> {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);
    const hasOutline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
    const hasShadow = style.boxShadow !== 'none' && style.boxShadow !== '';

    return hasOutline || hasShadow;
  });
}

/** `from` is clicked to set where Tab starts, as a user would; without it the walk starts at the top of the page. */
export async function tabTo(
  page: Page,
  target: Locator,
  options: { from?: Locator; limit?: number } = {},
): Promise<number> {
  const limit = options.limit ?? 150;

  if (options.from) {
    await options.from.click();
  } else {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  }

  for (let i = 1; i <= limit; i++) {
    await page.keyboard.press('Tab');

    const isFocused = await target.evaluate((node) => node === document.activeElement);

    if (isFocused) {
      return i;
    }
  }

  throw new Error(`Tab did not reach the element in ${limit} presses`);
}

/** Tab is counted from here, so that a trap in the specimen before does not hide this one. */
export function captionOf(page: Page, label: string): Locator {
  return item(page, label).locator('figcaption');
}

/** A native button gives a click for activation by keys too. */
export async function countClicks(target: Locator): Promise<() => Promise<number>> {
  await target.evaluate((node) => {
    const element = node as HTMLElement & { __clicks?: number };

    element.__clicks = 0;

    node.addEventListener('click', () => {
      element.__clicks = (element.__clicks ?? 0) + 1;
    });
  });

  return () =>
    target.evaluate((node) => (node as HTMLElement & { __clicks?: number }).__clicks ?? -1);
}

/**
 * The default outline of the browser (auto) does not count: a component without a focus style of its own has it too.
 */
export async function outlineVisible(element: Locator): Promise<boolean> {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);

    return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2;
  });
}

/** Written by hand; radios are left out because Tab takes one of a group, which is checked through role=radiogroup. */
export const TABBABLE_SELECTOR =
  'button:not([disabled]):not([role="radio"]), input:not([disabled]), textarea:not([disabled]), [role="switch"]:not([disabled]), [role="combobox"]:not([disabled])';

export async function forceColors(page: Page, theme: ThemeChoice): Promise<void> {
  await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });
  expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
}
