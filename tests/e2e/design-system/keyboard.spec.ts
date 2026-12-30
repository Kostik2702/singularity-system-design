import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  TABBABLE_SELECTOR,
  captionOf,
  THEMES,
  countClicks,
  item,
  openGallery,
  openLive,
  outlineVisible,
  tabTo,
} from './support';

// П3 / К3: каждый интерактивный компонент достижим Tab, фокус виден, срабатывает с клавиатуры.
// Берутся примеры «normal»: у примеров «focus» контур нарисован всегда и ничего не доказывает.

/** Фокус пришёл по Tab, контур был невиден до этого и виден после (контроль: «до» красное при неверной выборке). */
async function expectFocusRingByTab(
  page: Page,
  focusTarget: Locator,
  from?: Locator,
): Promise<void> {
  expect(
    await outlineVisible(focusTarget),
    'до фокуса контур уже виден: проверка ничего не доказывает',
  ).toBe(false);
  await tabTo(page, focusTarget, { from });
  await expect(focusTarget).toBeFocused();
  expect(await focusTarget.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  expect(await outlineVisible(focusTarget), 'фокус не виден').toBe(true);
}

/**
 * Escape, нажатый в первые миллисекунды после появления окна или подсказки, иногда не доходит
 * (измерено: 2 из 10 без паузы, 0 из 10 после паузы 600 мс). Нажатие повторяется, пока результат
 * не наступит; если Escape не работает вовсе, тест краснеет по таймауту.
 */
async function pressEscapeUntil(page: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.keyboard.press('Escape');
    await check();
  }).toPass({ timeout: 8000 });
}

for (const theme of THEMES) {
  test.describe(`клавиатура, тема ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await openGallery(page, theme);
    });

    // Button, IconButton, ListItem: родная кнопка, Enter и пробел дают по одному срабатыванию.
    for (const [component, label] of [
      ['Button', 'Button / default / normal'],
      ['IconButton', 'IconButton / 30 / normal'],
      ['ListItem', 'ListItem / обычный / normal'],
    ] as const) {
      test(`${component}: Tab, фокус виден, Enter и пробел срабатывают`, async ({ page }) => {
        const target = item(page, label).getByRole('button');

        await expect(target).toHaveCount(1);
        const clicks = await countClicks(target);

        await expectFocusRingByTab(page, target, captionOf(page, label));
        expect(await clicks()).toBe(0);
        await page.keyboard.press('Enter');
        expect(await clicks(), 'Enter не сработал').toBe(1);
        await page.keyboard.press('Space');
        expect(await clicks(), 'пробел не сработал').toBe(2);
        await page.keyboard.press('a');
        expect(await clicks(), 'посторонняя клавиша сработала как нажатие').toBe(2);
      });
    }

    test('Button disabled: Tab его не берёт, Enter не срабатывает', async ({ page }) => {
      const target = item(page, 'Button / default / disabled').getByRole('button');

      await expect(target).toBeDisabled();
      const clicks = await countClicks(target);

      await target.focus({ timeout: 1000 }).catch(() => undefined);
      await page.keyboard.press('Enter');
      expect(await clicks()).toBe(0);
      await expect(
        page.locator('[data-gallery-item^="Button / "] button:disabled'),
      ).not.toHaveCount(0);
    });

    for (const [component, label, key] of [
      ['Input', 'Input / placeholder', 'abc'],
      ['Textarea', 'Textarea / placeholder', 'abc'],
    ] as const) {
      test(`${component}: Tab, фокус виден, ввод попадает в поле`, async ({ page }) => {
        const target = item(page, label).getByRole('textbox');

        await expect(target).toHaveCount(1);
        await expect(target).toHaveValue('');
        await expectFocusRingByTab(page, target, captionOf(page, label));
        await page.keyboard.type(key);
        await expect(target).toHaveValue(key);
      });
    }

    test('Textarea: Enter переносит строку', async ({ page }) => {
      const target = item(page, 'Textarea / placeholder').getByRole('textbox');

      await tabTo(page, target, { from: captionOf(page, 'Textarea / placeholder') });
      await page.keyboard.type('a');
      await page.keyboard.press('Enter');
      await page.keyboard.type('b');
      await expect(target).toHaveValue('a\nb');
    });

    test('Select: Tab, фокус виден, открывается Enter, стрелки меняют выбор (отключённый пропускается), Enter подтверждает', async ({
      page,
    }) => {
      const trigger = item(page, 'Select / normal').getByRole('combobox');

      await expect(trigger).toHaveText(/Service/);
      await expectFocusRingByTab(page, trigger, captionOf(page, 'Select / normal'));
      await page.keyboard.press('Enter');
      const list = page.getByRole('listbox');

      await expect(list).toBeVisible();
      await expect(list.getByRole('option', { name: 'Cache' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await page.keyboard.press('ArrowDown');
      await expect(list.getByRole('option', { name: 'Database' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(
        list.getByRole('option', { name: 'Queue' }),
        'фокус ушёл на отключённый Cache',
      ).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(list).toBeHidden();
      await expect(trigger).toHaveText(/Queue/);
      await expect(trigger).toBeFocused();
    });

    test('Select: Escape закрывает список без изменения значения и возвращает фокус', async ({
      page,
    }) => {
      const trigger = item(page, 'Select / normal').getByRole('combobox');

      await tabTo(page, trigger, { from: captionOf(page, 'Select / normal') });
      await page.keyboard.press('Enter');
      await expect(page.getByRole('listbox')).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox')).toBeHidden();
      await expect(trigger).toHaveText(/Service/);
      await expect(trigger).toBeFocused();
    });

    test('Switch: Tab, фокус виден, пробел переключает туда и обратно', async ({ page }) => {
      const target = item(page, 'Switch / выключен / normal').getByRole('switch');

      await expect(target).toHaveAttribute('aria-checked', 'false');
      await expectFocusRingByTab(page, target, captionOf(page, 'Switch / выключен / normal'));
      await page.keyboard.press('Space');
      await expect(target).toHaveAttribute('aria-checked', 'true');
      await page.keyboard.press('Space');
      await expect(target).toHaveAttribute('aria-checked', 'false');
    });

    test('Switch disabled: Tab его не берёт, пробел не переключает', async ({ page }) => {
      const target = item(page, 'Switch / выключен / disabled').getByRole('switch');

      await expect(target).toBeDisabled();
      await target.focus({ timeout: 1000 }).catch(() => undefined);
      await page.keyboard.press('Space');
      await expect(target).toHaveAttribute('aria-checked', 'false');
    });

    // Radix RadioGroup: стрелку нужно удерживать, иначе нажатие не успевает обработаться.
    test('SegmentedControl: Tab берёт выбранный сегмент, стрелки меняют выбор', async ({
      page,
    }) => {
      const group = item(page, 'SegmentedControl / normal').getByRole('radiogroup');
      const select = group.getByRole('radio', { name: 'Select' });
      const pan = group.getByRole('radio', { name: 'Pan' });

      await expect(select).toHaveAttribute('aria-checked', 'true');
      await expectFocusRingByTab(page, select, captionOf(page, 'SegmentedControl / normal'));
      await page.keyboard.press('ArrowRight', { delay: 80 });
      await expect(pan).toHaveAttribute('aria-checked', 'true');
      await expect(select).toHaveAttribute('aria-checked', 'false');
      await expect(pan).toBeFocused();
      await page.keyboard.press('ArrowLeft', { delay: 80 });
      await expect(select).toHaveAttribute('aria-checked', 'true');
    });

    test('RadioCard: Tab берёт выбранную карточку, стрелки меняют выбор', async ({ page }) => {
      const group = item(page, 'RadioCard / normal').getByRole('radiogroup');
      const png = group.getByRole('radio', { name: /PNG image/ });
      const svg = group.getByRole('radio', { name: /SVG image/ });

      await expect(png).toHaveAttribute('aria-checked', 'true');
      await expectFocusRingByTab(page, png, captionOf(page, 'RadioCard / normal'));
      await page.keyboard.press('ArrowDown', { delay: 80 });
      await expect(svg).toHaveAttribute('aria-checked', 'true');
      await expect(png).toHaveAttribute('aria-checked', 'false');
      await expect(svg).toBeFocused();
    });

    test('Icon: декоративный значок не получает фокус и скрыт от чтения, подписанный имеет имя', async ({
      page,
    }) => {
      const decorative = item(page, 'Icon / settings').locator('svg');

      await expect(decorative).toHaveCount(1);
      await expect(decorative).toHaveAttribute('aria-hidden', 'true');
      expect(
        await decorative.evaluate(
          (element) => (element as unknown as { tabIndex: number }).tabIndex,
        ),
      ).toBe(-1);
      const labelled = item(page, 'Icon / labelled (role=img)').getByRole('img', { name: 'Save' });

      await expect(labelled).toHaveCount(1);
      const focusable = await item(page, 'Icon / settings').locator(TABBABLE_SELECTOR).count();

      expect(focusable).toBe(0);
    });

    test('обход Tab по всей галерее: нет ловушки, достигнуты все интерактивные элементы, отключённые пропущены', async ({
      page,
    }) => {
      // ожидаемое: всё, что по руками написанному списку должно быть в порядке Tab
      const expected = await page.evaluate((selection) => {
        const visible = (element: Element) => {
          const rect = element.getBoundingClientRect();

          return rect.width > 0 && rect.height > 0;
        };

        const direct = Array.from(document.querySelectorAll(selection)).filter(visible);
        const groups = Array.from(
          document.querySelectorAll('[role="radiogroup"]:has([role="radio"]:not([disabled]))'),
        ).map(
          (element) =>
            element.closest('[data-gallery-item]')?.getAttribute('data-gallery-item') ?? '',
        );

        // переключатель темы в шапке уже пройден: обход идёт с места, куда щёлкнул openGallery
        return { direct: direct.length, groups: groups.filter((group) => group !== '') };
      }, TABBABLE_SELECTOR);

      expect(expected.direct).toBeGreaterThan(30);
      expect(expected.groups.length).toBeGreaterThan(0);

      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const reached: { tag: string; role: string; disabled: boolean; where: string }[] = [];
      const limit = expected.direct + expected.groups.length + 20;
      let trapped = true;

      for (let i = 0; i < limit; i++) {
        await page.keyboard.press('Tab');
        const info = await page.evaluate(() => {
          const element = document.activeElement;

          if (!element || element === document.body) {
            return null;
          }

          return {
            tag: element.tagName,
            role: element.getAttribute('role') ?? '',
            disabled: (element as HTMLButtonElement).disabled === true,
            where: element.closest('[data-gallery-item]')?.getAttribute('data-gallery-item') ?? '',
          };
        });

        if (info === null) {
          trapped = false;
          break;
        }

        reached.push(info);
      }

      expect(
        trapped,
        `Tab не вышел из галереи за ${limit} нажатий (ловушка клавиатуры), последние остановки: ${[...new Set(reached.slice(-5).map((stop) => stop.where))].join(' | ')}`,
      ).toBe(false);
      expect(reached.filter((stop) => stop.disabled)).toEqual([]);
      expect(reached.filter((stop) => stop.role !== 'radio').length).toBeGreaterThanOrEqual(
        expected.direct,
      );
      // в каждой группе с доступными переключателями Tab берёт ровно один
      const radioStops = reached.filter((stop) => stop.role === 'radio').map((stop) => stop.where);

      expect([...radioStops].sort()).toEqual([...expected.groups].sort());
    });
  });
}

// Dialog и Tooltip в галерее показаны только «на месте» (inline); живое поведение проверяется
// настоящими компонентами, собранными на странице (live-harness.js).
for (const theme of THEMES) {
  test.describe(`Dialog и Tooltip с клавиатуры, тема ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await openLive(page, theme);
    });

    test('Dialog: Enter открывает, фокус внутри, Tab не выходит, Escape закрывает и возвращает фокус', async ({
      page,
    }) => {
      const trigger = page.getByRole('button', { name: 'Open dialog' });

      await expectFocusRingByTab(page, trigger);
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Delete sheet' });

      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('The sheet and all its nodes will be removed.');
      expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
        true,
      );

      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab');
        expect(
          await dialog.evaluate((element) => element.contains(document.activeElement)),
          `Tab №${i + 1} вывел фокус из окна`,
        ).toBe(true);
      }

      await page.keyboard.press('Shift+Tab');
      expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
        true,
      );
      await pressEscapeUntil(page, async () => expect(dialog).toBeHidden({ timeout: 700 }));
      await expect(trigger).toBeFocused();
    });

    test('Dialog: кнопка «Cancel» закрывает окно Enter-ом и возвращает фокус', async ({ page }) => {
      const trigger = page.getByRole('button', { name: 'Open dialog' });

      await trigger.focus();
      await page.keyboard.press('Space');
      const dialog = page.getByRole('dialog');

      await expect(dialog).toBeVisible();
      await page.getByRole('button', { name: 'Cancel' }).focus();
      await page.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    });

    test('Tooltip: появляется по фокусу Tab, исчезает по Escape и когда фокус уходит', async ({
      page,
    }) => {
      const anchor = page.getByRole('button', { name: 'Undo' });

      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await tabTo(page, anchor);
      const tip = page.getByRole('tooltip');

      await expect(tip).toBeVisible();
      await expect(tip).toHaveText('Undo last change');
      await expect(anchor).toHaveAttribute('aria-describedby', /.+/);
      await pressEscapeUntil(page, async () => expect(tip).toHaveCount(0, { timeout: 700 }));
      // повторный фокус: уход фокуса прячет подсказку
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(anchor).toBeFocused();
      await expect(tip).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: 'Other' })).toBeFocused();
      await expect(tip).toHaveCount(0);
    });
  });
}
