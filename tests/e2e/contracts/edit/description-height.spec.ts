// The height of the description of a field, compared with a second measure (fitOf in support/description-field.ts),
// not with the hidden copy on which the code itself holds it.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { box, editor } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import { setTheme } from '@tests/e2e/contracts/support/world';
import {
  bodyOf,
  descriptionAt,
  expectFits,
  fieldRow,
  fitOf,
  type Fit,
  openEdit,
} from '@tests/e2e/contracts/support/description-field';

test.use({ locale: 'en-US' });

function lines(count: number) {
  return Array.from({ length: count }, (_, i) => `line ${i + 1}`).join('\n');
}

const LONG = 'several words of text '.repeat(19).slice(0, 400).trimEnd().padEnd(400, 'x');
const URL200 = `https://example.com/${'a'.repeat(180)}`;
const WIDE = { width: 1280, height: 800 };

function noFieldSizing(page: Page) {
  return page.addStyleTag({ content: 'textarea { field-sizing: fixed !important }' });
}

function columns(page: Page) {
  return editor(page)
    .locator('[data-block="body"] th')
    .evaluateAll((headCells) =>
      headCells.map((headCell) => Math.round(headCell.getBoundingClientRect().width * 10) / 10),
    );
}

function regionOverflow(page: Page) {
  return editor(page)
    .locator('[data-block="body"] [role=region]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
}

for (const [name, text, tall] of [
  ['empty', '', 32],
  ['one line', 'one line', 32],
  ['three lines', lines(3), null],
  ['twelve lines', lines(12), null],
  ['400 characters with spaces', LONG, null],
  ['an address of 200 characters', URL200, null],
  ['one and an empty line', 'one\n', null],
] as const) {
  test(`${name}: fully visible, the columns stay as they were`, async ({ page }) => {
    await openEdit(page, bodyOf([text, 'x']), WIDE);
    const field = descriptionAt(page, 0);

    await expect(field).toHaveValue(text);
    const fit = await expectFits(field, name);

    if (tall === null) {
      expect(fit.height).toBeGreaterThan(32 + 10);
    } else {
      expect(fit.height).toBe(tall);
    }

    const wide = await columns(page);

    expect(await regionOverflow(page)).toBe(0);

    if (name === 'three lines') {
      // Two lines of text more: the height of a line comes from the computed style of the field
      const line = await field.evaluate((element) =>
        parseFloat(getComputedStyle(element).lineHeight),
      );

      expect(fit.height - 32).toBeCloseTo(2 * line, 0);
    }

    if (name === 'one line') {
      const tops = await fieldRow(page, 0).evaluate((row) =>
        Array.from(row.querySelectorAll('input,textarea'), (element) => {
          const [rect, style] = [element.getBoundingClientRect(), getComputedStyle(element)];
          const line = parseFloat(style.lineHeight);

          // The first line: a one-line field centres its text, a multi-line one starts at the top padding
          return element.tagName === 'INPUT'
            ? rect.top + rect.height / 2
            : rect.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) + line / 2;
        }),
      );

      expect(tops).toHaveLength(2);
      expect(Math.abs(tops[0]! - tops[1]!)).toBeLessThanOrEqual(1);
    }

    await field.fill('x');
    expect((await fitOf(field)).height).toBe(32);
    expect(await columns(page)).toEqual(wide);
  });
}

// The minimum is the number of the code (`min-w-41` in ui/components/textarea): the width of a one-line field depends
// on the machine. See docs/code/testing.md, "tests/e2e/contracts: the height of a description".
const MIN_DESCRIPTION = 164;
// The shares of the other columns depend on the width of the substituted field and on the font of the machine.
const NEAR = 8;

// Every description cell gets a copy of the name field of its row, in the ordinary font of a description
function swapForSingleLines(block: Locator) {
  return block.locator('tbody tr').evaluateAll((rows) =>
    rows
      .map((row) => {
        const copy = row.querySelector('input')!.parentElement!.cloneNode(true) as HTMLElement;
        const input = copy.querySelector('input')!;

        input.classList.remove('font-mono');
        row.querySelector('textarea')!.closest('td')!.replaceChildren(copy);

        return input;
      })
      .map((input) => input.getBoundingClientRect().width),
  );
}

// The own width of a one-line field on this machine: a copy outside the table, where nothing stretches it
function naturalWidth(block: Locator, column: number) {
  return block
    .locator(`tbody tr:first-child td:nth-child(${column + 1}) input`)
    .evaluate((element) => {
      const loose = element.cloneNode() as HTMLInputElement;

      loose.style.width = 'auto';
      document.body.append(loose);
      const { width } = loose.getBoundingClientRect();

      loose.remove();

      return width;
    });
}

interface Columns {
  now: number[];
  before: number[];
}

interface Substitution {
  column: number;
  shrunk: number;
  freed: number;
  seen: string;
}

/** The description column gave up what its field did; no other column moved past NEAR plus what was freed. */
function expectOtherColumnsKept(
  { now, before }: Columns,
  { column, shrunk, freed, seen }: Substitution,
): void {
  let gained = 0;

  now.forEach((widthNow, i) => {
    const gain = widthNow - before[i]!;

    if (i === column) {
      expect(Math.abs(-gain - shrunk), `the description column: ${seen}`).toBeLessThanOrEqual(1);
    } else {
      expect(gain, `column ${i} is narrower: ${seen}`).toBeGreaterThanOrEqual(-NEAR);
      expect(gain, `column ${i} is wider: ${seen}`).toBeLessThanOrEqual(NEAR + freed);
      gained += Math.max(0, gain);
    }
  });

  expect(gained, `growth of the other columns: ${seen}`).toBeLessThanOrEqual(freed + NEAR);
}

for (const width of [800, 700, 640]) {
  test(`narrow window ${width}: the description is no narrower than its minimum, the columns are the same`, async ({
    page,
  }) => {
    await openEdit(page, bodyOf(['x', 'y']), WIDE);
    await page.setViewportSize({ width, height: 800 });
    const block = editor(page).locator('[data-block="body"]');
    const field = descriptionAt(page, 0);
    const own = await field.evaluate((element) => element.getBoundingClientRect().width);
    const column = await field.evaluate((element) => element.closest('td')!.cellIndex);
    const now = await columns(page);
    const single = await swapForSingleLines(block);

    await expect(block.locator('textarea'), 'control: the descriptions are swapped').toHaveCount(0);
    expect(single).toHaveLength(2);
    const before = await columns(page);
    const natural = await naturalWidth(block, column);
    const seen = `columns ${now.join(' ')} / with one-line text ${before.join(' ')}, field ${own} / ${single[0]}, own ${natural}`;

    expect(own, `the description width: ${seen}`).toBeGreaterThanOrEqual(MIN_DESCRIPTION - 1);
    expect(now).toHaveLength(5);
    expect(before).toHaveLength(5);
    const freed = Math.max(0, Math.min(single[0]! - own, natural - MIN_DESCRIPTION));
    const shrunk = single[0]! - own;

    expectOtherColumnsKept({ now, before }, { column, shrunk, freed, seen });
  });
}

test('without field-sizing: one, three and twelve lines, a line added and erased', async ({
  page,
}) => {
  await openEdit(page, bodyOf(['one line', lines(3), lines(12)]), WIDE);
  await noFieldSizing(page);
  const heights: number[] = [];

  for (const i of [0, 1, 2]) {
    heights.push((await expectFits(descriptionAt(page, i), `field ${i}`)).height);
  }

  expect(heights[0]).toBe(32);
  expect(heights[2]).toBeGreaterThan(heights[1]!);
  const middle = descriptionAt(page, 1);

  await middle.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const grown = await expectFits(middle, 'an empty new line');

  expect(grown.height).toBeGreaterThan(heights[1]! + 10);
  await page.keyboard.type('more');
  expect((await expectFits(middle, 'after adding text')).height).toBe(grown.height);

  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Backspace');
  }

  expect((await expectFits(middle, 'after erasing')).height).toBe(heights[1]);
});

test.describe('the text changes other than by typing', () => {
  test('undo brought back one line, redo three', async ({ page }) => {
    await openEdit(page, bodyOf(['one']), WIDE);
    const field = descriptionAt(page, 0);

    await field.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');
    await page.keyboard.press('Enter');
    await page.keyboard.type('three');
    const tall = (await expectFits(field, 'three lines')).height;

    let value = await field.inputValue();

    while (value !== 'one') {
      await byTestId(page, 'btn-undo').click();
      value = await field.inputValue();
    }

    expect((await expectFits(field, 'after undo')).height).toBe(32);

    let isRedoable = await byTestId(page, 'btn-redo').isEnabled();

    while (isRedoable) {
      await byTestId(page, 'btn-redo').click();
      isRedoable = await byTestId(page, 'btn-redo').isEnabled();
    }

    await expect(field).toHaveValue('one\ntwo\nthree');
    expect((await expectFits(field, 'after redo')).height).toBe(tall);
  });

  test('the window narrowed by half and restored', async ({ page }) => {
    await openEdit(page, bodyOf([LONG, 'x']), { width: 1440, height: 800 });
    const field = descriptionAt(page, 0);
    const wide = (await expectFits(field, '1440')).height;

    await page.setViewportSize({ width: 720, height: 800 });
    expect((await expectFits(field, '720')).height).toBeGreaterThan(wide + 10);
    await page.setViewportSize({ width: 1440, height: 800 });
    expect((await expectFits(field, '1440 again')).height).toBe(wide);
  });

  test('a three-line field moved down', async ({ page }) => {
    await openEdit(page, bodyOf([lines(3), 'x']), WIDE);
    await fieldRow(page, 0).getByRole('button', { name: 'Move down' }).click();
    await expect(descriptionAt(page, 0)).toHaveValue('x');
    expect((await expectFits(descriptionAt(page, 0), 'the first')).height).toBe(32);
    expect((await expectFits(descriptionAt(page, 1), 'the second')).height).toBeGreaterThan(50);
  });

  test('a three-line field deleted, a one-line one takes its place', async ({ page }) => {
    await openEdit(page, bodyOf([lines(3), 'x']), WIDE);
    await page.getByRole('button', { name: 'Delete field f1' }).click();
    await expect(descriptionAt(page, 0)).toHaveValue('x');
    expect((await expectFits(descriptionAt(page, 0), 'the first')).height).toBe(32);
  });
});

// The entry into the edit mode and the click scroll the view for hundreds of ms more: wait until it stays
async function scrollToEndAndStay(page: Page): Promise<void> {
  let still = 0;

  await expect
    .poll(
      async () => {
        const moved = await editor(page).evaluate((fieldElement) => {
          let element = fieldElement.parentElement!;

          while (!/auto|scroll/.test(getComputedStyle(element).overflowY)) {
            element = element.parentElement!;
          }

          const was = element.scrollTop;

          element.scrollTop = element.scrollHeight;

          return Math.abs(element.scrollTop - was);
        });

        still = moved < 1 ? still + 1 : 0;

        return still;
      },
      { intervals: [150] },
    )
    .toBeGreaterThan(5);
}

/** The top of the field on the screen, then the scroll of every scrolled ancestor. */
function scrollPlace(field: Locator) {
  return field.evaluate((fieldElement) => {
    const at = [Math.round(fieldElement.getBoundingClientRect().top)];

    for (let element = fieldElement.parentElement; element; element = element.parentElement) {
      if (element.scrollHeight > element.clientHeight) {
        at.push(Math.round(element.scrollTop));
      }
    }

    return at;
  });
}

// A late scroll comes after hundreds of ms: the place has to hold after the typing too
async function expectPlaceHeld(field: Locator, before: number[]): Promise<void> {
  let calm = 0;

  await expect
    .poll(
      async () => {
        const now = await scrollPlace(field);

        now.forEach((value, i) =>
          expect(Math.abs(value - before[i]!), `${now}`).toBeLessThanOrEqual(1),
        );

        return ++calm;
      },
      { intervals: [150] },
    )
    .toBeGreaterThan(5);
}

test('typing in the last of 50 fields does not make the screen jump', async ({ page }) => {
  await openEdit(page, bodyOf(Array.from({ length: 50 }, () => 'text')), WIDE);
  const field = descriptionAt(page, 49);

  await field.click();
  await page.keyboard.press('End');
  await scrollToEndAndStay(page);
  const before = await scrollPlace(field);

  expect(before[1], 'control: the view is scrolled').toBeGreaterThan(1000);

  for (const key of 'abcdefghij') {
    await page.keyboard.type(key);
    await expect.poll(() => field.inputValue()).toMatch(new RegExp(`${key}$`));
    const now = await scrollPlace(field);

    expect(now).toHaveLength(before.length);
    now.forEach((value, i) =>
      expect(Math.abs(value - before[i]!), `${key}: ${now} against ${before}`).toBeLessThanOrEqual(
        1,
      ),
    );
  }

  await expectPlaceHeld(field, before);
});

// Texts on which the copy (a pseudo-element) and the field could wrap differently.
const HARD: [string, string][] = [
  ['trailing line breaks', 'one\n\n\n'],
  ['a leading line break', '\none'],
  ['tabs', `a\tb\t\tc\t${'word\t'.repeat(30)}`],
  ['spaces at the line edge', `${'word '.repeat(30)}${' '.repeat(120)}`],
  ['a long word', 'W'.repeat(300)],
  ['cyrillic', 'Широкая электрификация южных губерний '.repeat(8)],
  ['a cyrillic word without spaces', 'Щ'.repeat(150)],
  ['ideographs', '漢字仮名交じり文'.repeat(20)],
  ['emoji and joined glyphs', '👩‍👩‍👧‍👦🇺🇦é́ '.repeat(25)],
  ['non-breaking spaces', 'слово\u00a0слово\u00a0'.repeat(20)],
  ['soft hyphens and hyphens', 'пере\u00adнос-слова/путь?a=b&c '.repeat(12)],
  ['zero width', 'abc\u200bdef\u2060ghi'.repeat(30)],
  ['Unicode line separators', 'one\u2028two\u2029three\u0085four'],
  ['a lone \\r and \\r\\n', 'one\rtwo\r\nthree'],
  ['right to left', 'שלום עולם '.repeat(30)],
  ['quotes and backslashes', "\"\\a \\'attr(x)\\' ".repeat(20)],
];

function isMisfit(fit: Fit): boolean {
  const isHidden = fit.hiddenY > 0 || fit.hiddenX > 0;

  return isHidden || fit.scrolled !== 0 || Math.abs(fit.height - fit.need) > 1;
}

async function sweep(page: Page, widths: number[], height = 900) {
  await openEdit(page, bodyOf(HARD.map(([, text]) => text)), { width: widths[0]!, height });
  const bad: string[] = [];

  for (const width of widths) {
    await page.setViewportSize({ width, height });

    for (const [i, [name]] of HARD.entries()) {
      const fit = await fitOf(descriptionAt(page, i));

      if (isMisfit(fit)) {
        bad.push(`${width} ${name}: ${JSON.stringify(fit)}`);
      }
    }
  }

  expect(bad).toEqual([]);
}

test('the copy and the field wrap hard texts the same way, window width 640-1440', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await sweep(page, [640, 701, 777, 853, 960, 1024, 1111, 1280, 1337, 1440]);
});

for (const [zoom, scale] of [
  ['90', 0.9],
  ['150', 1.5],
] as const) {
  test.describe(`zoom ${zoom} %`, () => {
    test.use({ deviceScaleFactor: scale });

    test('the copy and the field wrap the same way', async ({ page }) => {
      test.setTimeout(120_000);
      const css = (px: number) => Math.round(px / scale);

      await sweep(page, [css(1024), css(1280), css(1440)], css(900));
    });
  });
}

test('typing one character at a time past the line end: everything is visible after each key press', async ({
  page,
}) => {
  await openEdit(page, bodyOf(['one']), { width: 1024, height: 800 });
  const field = descriptionAt(page, 0);

  await field.click();
  await page.keyboard.press('End');
  const seen = new Set<number>();

  for (const key of `${' wide words and more words'.repeat(4)} ${'x'.repeat(20)}`) {
    await page.keyboard.type(key);
    seen.add((await expectFits(field, `after "${key}"`)).height);
  }

  expect(seen.size, 'control: the line did wrap').toBeGreaterThan(1);
});

function lookOf(element: Locator) {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);

    return {
      border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor} ${style.borderTopLeftRadius}`,
      outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}`,
      back: style.backgroundColor,
      color: style.color,
      opacity: style.opacity,
      cursor: style.cursor,
    };
  });
}

// The focus ring (2px and 1px offset) is not clipped by any ancestor
function clippingAncestor(field: Locator) {
  return field.evaluate((fieldElement) => {
    const rect = fieldElement.getBoundingClientRect();

    for (let element = fieldElement.parentElement; element; element = element.parentElement) {
      const style = getComputedStyle(element);

      if (style.overflowX === 'visible' && !/paint|strict|content/.test(style.contain)) {
        continue;
      }

      const bounds = element.getBoundingClientRect();

      const isCutAcross = rect.left - 3 < bounds.left || rect.right + 3 > bounds.right;

      if (isCutAcross || rect.top - 3 < bounds.top) {
        return element.className;
      }
    }

    return null;
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`border, hover and focus match the name field, ${theme} theme`, async ({ page }, info) => {
    await openEdit(page, bodyOf([lines(3), 'x']), WIDE);
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to diagram' }).click();
    await setTheme(page, theme);
    await byTestId(page, 'contracts-entry').click();
    await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const field = descriptionAt(page, 0);
    const name = box(fieldRow(page, 0), 'Field');
    const block = editor(page).locator('[data-block="body"]');
    const shot = (state: string) => block.screenshot({ path: info.outputPath(`${state}.png`) });
    const calm = await lookOf(field);

    expect(calm).toEqual(await lookOf(name));
    await name.hover();
    const hoverName = await lookOf(name);

    await field.hover();
    expect(await lookOf(field)).toEqual(hoverName);
    expect(hoverName.border).not.toBe(calm.border); // Control: hovering changes the border
    await shot('hover');
    await page.mouse.move(2, 2);
    await name.focus();
    const focusName = await lookOf(name);

    await field.focus();
    expect(await lookOf(field)).toEqual(focusName);
    expect(focusName.outline).not.toBe(calm.outline);
    await shot('focus');
    const cut = await clippingAncestor(field);

    expect(cut).toBeNull();

    for (const element of [field, name]) {
      await element.evaluate((node) => {
        (node as HTMLInputElement).disabled = true;
      });
    }

    expect(await lookOf(field)).toEqual(await lookOf(name));
    await shot('disabled');
  });
}
