/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export type Theme = 'dark' | 'light';
export const THEMES: readonly Theme[] = ['dark', 'light'];

/** Список написан руками: компонент, пропавший из галереи, должен ронять тесты. */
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

/** data-gallery-item имеет вид «Компонент / пример»; « / » отличает Icon от IconButton. */
export function itemsOf(page: Page, component: string): Locator {
  return page.locator(`[data-gallery-item^="${component} / "]`);
}

export function item(page: Page, label: string): Locator {
  return page.locator(`[data-gallery-item="${label}"]`);
}

/** Открывает галерею и включает тему кнопкой самой галереи (так её включает пользователь). */
export async function openGallery(page: Page, theme: Theme): Promise<void> {
  await page.goto('/?gallery');
  await expect(page.locator('[data-gallery-item]').first()).toBeVisible();
  const switcher = page.getByTestId('gallery-theme');
  // Атрибут data-theme галерея сама не ставит: нужная тема задаётся переключением туда и обратно,
  // потому что выбор уже выбранного значения событие не порождает.
  const other: Theme = theme === 'dark' ? 'light' : 'dark';

  await switcher.getByRole('radio', { name: other }).click();
  await switcher.getByRole('radio', { name: theme }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

const harnessUrl = '/@fs' + fileURLToPath(new URL('./live-harness.js', import.meta.url));

/** Открывает галерею, выбирает тему и монтирует на странице настоящие Dialog и Tooltip. */
export async function openLive(page: Page, theme: Theme): Promise<void> {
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

/** Достаточно нарушений serious/critical для провала; остальные возвращаются для отчёта. */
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

/** Всё, что может показывать фокус: контур, тень, рамка, фон. */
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

/** Контур или тень настоящие: не none и не нулевой ширины. */
export async function hasFocusIndicator(element: Locator): Promise<boolean> {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);
    const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
    const shadow = style.boxShadow !== 'none' && style.boxShadow !== '';

    return outline || shadow;
  });
}

/**
 * Нажимает Tab, пока фокус не попадёт на элемент; возвращает число нажатий. Не нашёл за limit — тест красный.
 * from: куда щёлкнуть, чтобы задать точку отсчёта (как делает пользователь); без него отсчёт идёт с начала страницы.
 */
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

    if (await target.evaluate((node) => node === document.activeElement)) {
      return i;
    }
  }

  throw new Error(`Tab не дошёл до элемента за ${limit} нажатий`);
}

/** Подпись примера галереи: от неё отсчитывается Tab, чтобы ловушка в соседнем примере не скрывала этот. */
export function captionOf(page: Page, label: string): Locator {
  return item(page, label).locator('figcaption');
}

/** Считает клики по элементу: клавиатурная активация родной кнопки даёт click. */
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
 * Контур фокуса нарисован самим компонентом: сплошной, не тоньше 2 px. Контур браузера по умолчанию
 * (outline-style: auto) не считается: он появляется и у компонента без собственного стиля фокуса.
 */
export async function outlineVisible(element: Locator): Promise<boolean> {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);

    return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2;
  });
}

/**
 * Элементы, до которых обязан дойти Tab; список написан руками, независимо от компонентов.
 * Радиокнопки сюда не входят: в группе Tab берёт одну (проверяется по role=radiogroup отдельно).
 */
export const TABBABLE_SELECTOR =
  'button:not([disabled]):not([role="radio"]), input:not([disabled]), textarea:not([disabled]), [role="switch"]:not([disabled]), [role="combobox"]:not([disabled])';
