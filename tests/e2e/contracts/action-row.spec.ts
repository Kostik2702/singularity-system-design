// Heights of rows without text wrapping come from the set field height and line-height; 21 px above the bar is the area
// padding of 20 and the sheet border of 1.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { AUTH_WORLD, enterContracts, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US', viewport: { width: 1280, height: 800 } });

function fields(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `f${i}`,
    name: `field_${String(i).padStart(2, '0')}`,
    type: 'string',
    required: i % 2 === 0,
    description: `about ${i}`,
  }));
}

function bar(page: Page): Locator {
  return page.locator('[data-actions]');
}

function names(page: Page): Locator {
  return byTestId(page, 'contract-editor').getByRole('textbox', { name: 'Field', exact: true });
}

async function openList(page: Page, contracts: Record<string, unknown>[]) {
  await openWorld(page, { ...AUTH_WORLD, contracts: { e_web_auth: contracts } });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row').first()).toBeVisible();
}

async function openRead(page: Page, body: unknown[] = fields(50)) {
  await openList(page, [
    createHttpEntry('c1', { method: 'POST', path: '/one', title: 'One', body }),
  ]);
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
}

async function openEdit(page: Page, body: unknown[] = fields(50)) {
  await openRead(page, body);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(names(page)).toHaveCount(body.length);
}

/** Waits until the action bar stops moving. */
async function scrollArea(page: Page, to: number | 'end'): Promise<void> {
  const got = await bar(page).evaluate(async (element, to) => {
    let area = element.parentElement!;

    while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
      area = area.parentElement!;
    }

    const frame = () => new Promise((done) => requestAnimationFrame(done));
    let last = '';

    for (let i = 0, still = 0; i < 300 && still < 8; i++) {
      // The height of rows not yet seen is approximate, so the end is set again on every frame
      area.scrollTop = to === 'end' ? area.scrollHeight : to;
      await frame();
      const now = `${area.scrollTop} ${area.scrollHeight} ${element.getBoundingClientRect().top}`;

      still = now === last ? still + 1 : 0;
      last = now;
    }

    return { top: area.scrollTop, max: area.scrollHeight - area.clientHeight };
  }, to);

  if (to === 'end') {
    expect(got.top).toBeGreaterThan(got.max - 1);
  } else {
    expect(got.top).toBe(to);
  }
}

interface Band {
  from: number;
  to: number;
  step?: number;
}

/**
 * What lies on top at the points of a band of the area, from `from` to `to` px below its top. `step` is 1 where no
 * foreign point may be and coarser only for a control.
 */
function strip(page: Page, { from, to, step = 1 }: Band) {
  return bar(page).evaluate(
    (element, [from, to, step]) => {
      let area = element.parentElement!;

      while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
        area = area.parentElement!;
      }

      const sheet = element.parentElement!;
      const bounds = area.getBoundingClientRect();
      const rect = sheet.getBoundingClientRect();
      const xs = [rect.left + 1.5, rect.left + 8.5, rect.right - 8.5, rect.right - 1.5];

      for (let x = rect.left + 12; x < rect.right - 10; x += 7) {
        xs.push(x);
      }

      const seen = { bar: 0, sheet: 0, area: 0 };
      const foreign: string[] = [];

      for (let y = bounds.top + from! + 0.5; y < bounds.top + to!; y += step!) {
        for (const x of xs) {
          // Only the top element, not the whole stack under the point: with the stack the test ran out of time on CI
          const top = document.elementFromPoint(x, y)!;

          if (element.contains(top)) {
            seen.bar++;
          } else if (top === sheet) {
            seen.sheet++;
          } else if (top === area) {
            seen.area++;
          } else
          // Only the first points need a label for the failure message: textContent of a large ancestor is costly
          {
            foreign.push(
              foreign.length < 5
                ? `${Math.round(x)},${Math.round(y - bounds.top)} ${top.tagName} ${top.textContent.slice(0, 20)}`
                : '',
            );
          }
        }
      }

      return { gap: element.getBoundingClientRect().top - bounds.top, seen, foreign };
    },
    [from, to, step],
  );
}

/**
 * A hit test does not see transparency. The palette is switched by the attribute the app sets and put back in the same
 * frame.
 */
function barBackground(page: Page) {
  return bar(page).evaluate((element) => {
    const root = document.documentElement;
    const was = root.getAttribute('data-theme')!;
    // The colour is painted on a canvas, so any notation will do: rgb, oklch, color(), transparent
    const paint = document.createElement('canvas').getContext('2d')!;
    const read = (theme: string) => {
      root.setAttribute('data-theme', theme);
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = 'transparent'; // A notation the canvas does not know leaves this value, and the check goes red
      paint.fillStyle = getComputedStyle(element).backgroundColor;
      paint.fillRect(0, 0, 1, 1);

      return {
        token: getComputedStyle(root).getPropertyValue('--color-panel'),
        alpha: paint.getImageData(0, 0, 1, 1).data[3]!,
      };
    };

    const got = { dark: read('dark'), light: read('light') };

    root.setAttribute('data-theme', was);

    return got;
  });
}

async function expectStuck(page: Page, at: number | 'end') {
  await scrollArea(page, at);
  const top = await strip(page, { from: 0, to: 47 });

  expect(Math.abs(top.gap), `gap above the row at scroll ${at}: ${top.gap}`).toBeLessThan(0.5);
  expect(top.foreign.slice(0, 5), `in the top 47 px at scroll ${at}`).toEqual([]);
  expect(top.seen.bar).toBeGreaterThan(1000);
  // The sheet background shows only in the rounded corners of the stuck bar
  expect(top.seen.sheet + top.seen.area, 'background above the row corners').toBeLessThan(60);
  // Control: the same sampling below the bar finds the content of the view; full density is not needed here
  expect((await strip(page, { from: 52, to: 200, step: 8 })).foreign.length).toBeGreaterThan(50);
  // The bar background is opaque in both palettes, or the view shows through it
  const { dark, light } = await barBackground(page);

  expect(dark.token, 'control: the palette switched').not.toBe(light.token);
  expect([dark.alpha, light.alpha], 'action row background: dark, light').toEqual([255, 255]);
}

test('a list of 200 contracts: the action row is at the very top with nothing above it', async ({
  page,
}) => {
  await openList(
    page,
    Array.from({ length: 200 }, (_, i) => createHttpEntry(`c${i}`, { path: `/p${i}` })),
  );

  for (const at of [21, 200, 'end'] as const) {
    await expectStuck(page, at);
  }
});

test('editing a contract with 50 fields: the action row is at the very top with nothing above it', async ({
  page,
}) => {
  await openEdit(page);

  for (const at of [21, 200, 'end'] as const) {
    await expectStuck(page, at);
  }
});

test('viewing a contract with 50 fields: the action row is at the very top', async ({ page }) => {
  await openRead(page);
  await expectStuck(page, 200);
});

test('up to 21 px the action row moves with the sheet, only the background is above it', async ({
  page,
}) => {
  await openEdit(page);

  for (const [at, gap] of [
    [0, 21],
    [1, 20],
    [20, 1],
  ] as const) {
    await scrollArea(page, at);
    const got = await strip(page, { from: 0, to: gap });

    expect(Math.abs(got.gap - gap), `scroll ${at}: gap ${got.gap}`).toBeLessThan(0.5);
    expect(got.foreign, `scroll ${at}`).toEqual([]);

    // A press on a pixel border already reaches the bar, so the last pixel of the gap is not counted for it
    if (gap === 1) {
      continue;
    }

    const above = await strip(page, { from: 0, to: gap - 1 });

    expect(above.seen.bar, `scroll ${at}`).toBe(0);
    expect(above.seen.area + above.seen.sheet, `scroll ${at}`).toBeGreaterThan(1000);
  }
});

const ROWS = [
  {
    title: 'a one-line description',
    field: { name: 'one', description: 'a' },
    height: 45,
    nodes: 36,
  },
  {
    title: 'a 3-line description',
    field: { name: 'three', description: 'a\nb\nc' },
    height: 81.3,
    nodes: 36,
  },
  {
    title: 'a 12-line description',
    field: {
      name: 'twelve',
      description: Array.from({ length: 12 }, (_, i) => `l${i}`).join('\n'),
    },
    height: 245,
    nodes: 36,
  },
  {
    title: 'an empty name with a warning below it',
    field: { name: '', description: 'a' },
    // The number of lines of the warning depends on glyph widths, so the row height is derived from the cells
    height: null,
    nodes: 42,
  },
];

/** The height of a row of fields, the height its fields ask for and how far its controls are off the name field. */
function measureRow(row: Locator) {
  return row.evaluate((tableRow) => {
    const mid = (element: Element) => {
      const rect = element.getBoundingClientRect();

      return rect.top + rect.height / 2;
    };

    const name = tableRow.querySelector('input')!;
    const controls = [
      tableRow.querySelector('[role=switch]')!,
      ...tableRow.querySelector('td:last-child')!.querySelectorAll('button'),
    ];
    // Cells of the switch and the icons do not count: they must not stretch the row.
    const px = (value: string) => parseFloat(value);
    const byFields = Math.max(
      ...[...tableRow.children]
        .filter((cell) => cell.querySelector('input, textarea, [role=combobox]') !== null)
        .map((cell) => {
          const inner = [...cell.children].map((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);

            return [rect.top - px(style.marginTop), rect.bottom + px(style.marginBottom)] as const;
          });
          const own = getComputedStyle(cell);
          // `border-collapse`: a row gets half of the line above and half of the one below (the last one has none of
          // its own)
          const under = (row: Element) => px(getComputedStyle(row).borderBottomWidth);
          const line = (under(tableRow.previousElementSibling ?? tableRow) + under(tableRow)) / 2;

          return (
            Math.max(...inner.map((range) => range[1])) -
            Math.min(...inner.map((range) => range[0])) +
            px(own.paddingTop) +
            px(own.paddingBottom) +
            line
          );
        }),
    );

    return {
      byFields,
      height: tableRow.getBoundingClientRect().height,
      nodes: tableRow.querySelectorAll('*').length,
      off: controls.map((control) => Math.round((mid(control) - mid(name)) * 100) / 100),
    };
  });
}

test('the "Req." switch and the icons are centred on the name field', async ({ page }) => {
  await openEdit(
    page,
    ROWS.map((row, i) => ({ id: `f${i}`, type: 'string', required: i % 2 === 0, ...row.field })),
  );

  for (const [i, want] of ROWS.entries()) {
    const row = names(page).nth(i).locator('xpath=ancestor::tr[1]');
    const got = await measureRow(row);

    expect(
      Math.abs(got.height - (want.height ?? got.byFields)),
      `${want.title}: height ${got.height}, by the fields ${got.byFields}`,
    ).toBeLessThan(0.5);
    expect(got.off, `${want.title}: switch, up, down, delete`).toHaveLength(4);
    expect(
      got.off.filter((offset) => Math.abs(offset) > 1),
      `${want.title}: deviations ${got.off}`,
    ).toEqual([]);
    expect(got.nodes, `${want.title}: nodes`).toBe(want.nodes);
  }
});

test('Shift+Tab up through the edit view does not hide the focused element under the action row', async ({
  page,
}) => {
  test.slow();
  await openEdit(page);
  await names(page).nth(30).focus();
  const hidden: string[] = [];
  let inView = 0;

  for (let i = 1; i <= 160; i++) {
    await page.keyboard.press('Shift+Tab');
    const seen = await page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const element = document.activeElement!;
      const bar = document.querySelector('[data-actions]')!;
      const sheet = bar.parentElement!;

      if (!sheet.contains(element) || bar.contains(element)) {
        return null;
      }

      const rect = element.getBoundingClientRect();
      const barBottom = bar.getBoundingClientRect().bottom;
      const bottom = sheet.parentElement!.getBoundingClientRect().bottom;

      return {
        isWhole: rect.top >= barBottom - 0.5,
        shown: Math.min(rect.bottom, bottom) - Math.max(rect.top, barBottom),
        what: `${element.tagName} ${element.getAttribute('aria-label') ?? ''}`,
      };
    });

    if (seen === null) {
      continue;
    }

    inView++;

    if ((!seen.isWhole && seen.shown < 24) || seen.shown <= 0) {
      hidden.push(`${i}: ${seen.what} видно ${seen.shown}`);
    }
  }

  expect(inView, 'tab stops inside the view under the action row').toBeGreaterThan(140);
  expect(hidden).toEqual([]);
});
