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

/** Red when the outline was visible before the focus came, which is what a wrong selector would give. */
async function expectFocusRingByTab(
  page: Page,
  focusTarget: Locator,
  from?: Locator,
): Promise<void> {
  expect(
    await outlineVisible(focusTarget),
    'the outline is visible before focus: the check proves nothing',
  ).toBe(false);
  await tabTo(page, focusTarget, { from });
  await expect(focusTarget).toBeFocused();
  expect(await focusTarget.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  expect(await outlineVisible(focusTarget), 'the focus is not visible').toBe(true);
}

/**
 * Escape pressed right after a window appears is sometimes lost (2 of 10 without a pause, 0 after 600 ms), so it is
 * repeated; a dead Escape still ends in a timeout.
 */
async function pressEscapeUntil(page: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.keyboard.press('Escape');
    await check();
  }).toPass({ timeout: 8000 });
}

interface TabStop {
  tag: string;
  role: string;
  disabled: boolean;
  where: string;
}

// What must be in the Tab order by the hand-written selector.
function countExpectedStops(page: Page) {
  return page.evaluate((selection) => {
    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect();

      return rect.width > 0 && rect.height > 0;
    };

    const direct = Array.from(document.querySelectorAll(selection)).filter(visible);
    const groups = Array.from(
      document.querySelectorAll('[role="radiogroup"]:has([role="radio"]:not([disabled]))'),
    ).map(
      (element) => element.closest('[data-gallery-item]')?.getAttribute('data-gallery-item') ?? '',
    );

    // The theme switch of the header is already behind: the walk starts where openGallery clicked.
    return { direct: direct.length, groups: groups.filter((group) => group !== '') };
  }, TABBABLE_SELECTOR);
}

function focusedStop(page: Page): Promise<TabStop | null> {
  return page.evaluate(() => {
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
}

async function walkByTab(page: Page, limit: number) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const reached: TabStop[] = [];

  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    const stop = await focusedStop(page);

    if (stop === null) {
      return { reached, isTrapped: false };
    }

    reached.push(stop);
  }

  return { reached, isTrapped: true };
}

for (const theme of THEMES) {
  test.describe(`keyboard, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await openGallery(page, theme);
    });

    for (const [component, label] of [
      ['Button', 'Button / default / normal'],
      ['IconButton', 'IconButton / 30 / normal'],
      ['ListItem', 'ListItem / обычный / normal'],
    ] as const) {
      test(`${component}: Tab, focus is visible, Enter and space work`, async ({ page }) => {
        const target = item(page, label).getByRole('button');

        await expect(target).toHaveCount(1);
        const clicks = await countClicks(target);

        await expectFocusRingByTab(page, target, captionOf(page, label));
        expect(await clicks()).toBe(0);
        await page.keyboard.press('Enter');
        expect(await clicks(), 'Enter did not work').toBe(1);
        await page.keyboard.press('Space');
        expect(await clicks(), 'space did not work').toBe(2);
        await page.keyboard.press('a');
        expect(await clicks(), 'an unrelated key acted as a press').toBe(2);
      });
    }

    test('Button disabled: Tab skips it, Enter does nothing', async ({ page }) => {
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
      test(`${component}: Tab, focus is visible, typing goes into the field`, async ({ page }) => {
        const target = item(page, label).getByRole('textbox');

        await expect(target).toHaveCount(1);
        await expect(target).toHaveValue('');
        await expectFocusRingByTab(page, target, captionOf(page, label));
        await page.keyboard.type(key);
        await expect(target).toHaveValue(key);
      });
    }

    test('Textarea: Enter breaks the line', async ({ page }) => {
      const target = item(page, 'Textarea / placeholder').getByRole('textbox');

      await tabTo(page, target, { from: captionOf(page, 'Textarea / placeholder') });
      await page.keyboard.type('a');
      await page.keyboard.press('Enter');
      await page.keyboard.type('b');
      await expect(target).toHaveValue('a\nb');
    });

    test('Select: Tab, focus is visible, Enter opens, arrows change the choice (skipping the disabled one), Enter confirms', async ({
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
        'the focus moved to the disabled Cache',
      ).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(list).toBeHidden();
      await expect(trigger).toHaveText(/Queue/);
      await expect(trigger).toBeFocused();
    });

    test('Select: Escape closes the list without changing the value and returns the focus', async ({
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

    test('Switch: Tab, focus is visible, space toggles back and forth', async ({ page }) => {
      const target = item(page, 'Switch / выключен / normal').getByRole('switch');

      await expect(target).toHaveAttribute('aria-checked', 'false');
      await expectFocusRingByTab(page, target, captionOf(page, 'Switch / выключен / normal'));
      await page.keyboard.press('Space');
      await expect(target).toHaveAttribute('aria-checked', 'true');
      await page.keyboard.press('Space');
      await expect(target).toHaveAttribute('aria-checked', 'false');
    });

    test('Switch disabled: Tab skips it, space does not toggle', async ({ page }) => {
      const target = item(page, 'Switch / выключен / disabled').getByRole('switch');

      await expect(target).toBeDisabled();
      await target.focus({ timeout: 1000 }).catch(() => undefined);
      await page.keyboard.press('Space');
      await expect(target).toHaveAttribute('aria-checked', 'false');
    });

    // A radio group needs the arrow held down, or the press is not handled in time.
    test('SegmentedControl: Tab takes the selected segment, arrows change the choice', async ({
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

    test('RadioCard: Tab takes the selected card, arrows change the choice', async ({ page }) => {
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

    test('Icon: a decorative icon takes no focus and is hidden from screen readers, a labelled one has a name', async ({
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

    test('Tab through the whole gallery: no trap, every interactive element is reached, disabled ones are skipped', async ({
      page,
    }) => {
      const expected = await countExpectedStops(page);

      expect(expected.direct).toBeGreaterThan(30);
      expect(expected.groups.length).toBeGreaterThan(0);

      const limit = expected.direct + expected.groups.length + 20;
      const { reached, isTrapped } = await walkByTab(page, limit);

      expect(
        isTrapped,
        `expected Tab to leave the gallery, but it did not in ${limit} presses (keyboard trap); last stops: ${[...new Set(reached.slice(-5).map((stop) => stop.where))].join(' | ')}`,
      ).toBe(false);
      expect(reached.filter((stop) => stop.disabled)).toEqual([]);
      expect(reached.filter((stop) => stop.role !== 'radio').length).toBeGreaterThanOrEqual(
        expected.direct,
      );
      // Tab stops on exactly one radio of each group that has an enabled one.
      const radioStops = reached.filter((stop) => stop.role === 'radio').map((stop) => stop.where);

      expect([...radioStops].sort()).toEqual([...expected.groups].sort());
    });
  });
}

// The gallery shows Dialog and Tooltip only inline; live behaviour is checked on real components mounted by
// live-harness.js.
for (const theme of THEMES) {
  test.describe(`Dialog and Tooltip from the keyboard, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await openLive(page, theme);
    });

    test('Dialog: Enter opens, the focus is inside, Tab does not leave, Escape closes and returns the focus', async ({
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
          `Tab press ${i + 1} took the focus out of the dialog`,
        ).toBe(true);
      }

      await page.keyboard.press('Shift+Tab');
      expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
        true,
      );
      await pressEscapeUntil(page, async () => expect(dialog).toBeHidden({ timeout: 700 }));
      await expect(trigger).toBeFocused();
    });

    test('Dialog: the "Cancel" button closes the dialog on Enter and returns the focus', async ({
      page,
    }) => {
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

    test('Tooltip: appears on Tab focus, goes away on Escape and when the focus leaves', async ({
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
      // Leaving the element hides the tooltip, so focus can open it again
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
