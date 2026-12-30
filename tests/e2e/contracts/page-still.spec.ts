// The left column and the right panel are held by editor/page-still.spec.ts.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { createHttpEntry } from '@/model/fixtures-contracts';
import {
  areaToEnd,
  expectAreaScrolls,
  expectPageStill,
  expectWhole,
  placeOf,
  wheelDown,
} from './support/page-still';
import {
  AUTH_WORLD,
  clickEdge,
  enterContracts,
  openWorld,
  QUEUE_WORLD,
  selectEdge,
} from './support/world';
import { contractsView } from './support/rows';

test.use({ locale: 'en-US' });

const WIDE = { width: 1280, height: 800 };
const SMALL = { width: 960, height: 600 };
/** A window of 1280 x 800 at the zoom of 150 % */
const ZOOMED = { width: 853, height: 533 };

type Size = typeof WIDE;

interface BodyField {
  id: string;
  name: string;
  type: string;
  description: string;
  required?: boolean;
}

const LONG = 'veryLongFieldName'.repeat(10).slice(0, 147);

function fields(options: { isRequired?: boolean; isLong?: boolean } = {}) {
  return Array.from({ length: 50 }, (_, i) => {
    const field: BodyField = {
      id: `f${i}`,
      name: `${options.isLong ? LONG : 'field'}_${String(i).padStart(2, '0')}`,
      type: 'string',
      description: `about ${i}`,
    };

    if (options.isRequired !== false) {
      field.required = true;
    }

    return field;
  });
}

async function openList(page: Page, contracts: Record<string, unknown>[], size: Size) {
  await openWorld(
    page,
    { ...AUTH_WORLD, contracts: { e_web_auth: contracts } },
    { viewport: size },
  );
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row').first()).toBeVisible();
}

async function openRead(page: Page, size: Size, body = fields()) {
  await openList(
    page,
    [createHttpEntry('c1', { method: 'POST', path: '/one', title: 'One', body })],
    size,
  );
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
}

async function openEdit(page: Page, size: Size) {
  await openRead(page, size);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(names(page)).toHaveCount(50);
}

function names(page: Page): Locator {
  return byTestId(page, 'contract-editor').getByRole('textbox', { name: 'Field', exact: true });
}

function lastRow(page: Page): Locator {
  return contractsView(page).locator('tbody > tr').last();
}

const PLACES: { title: string; size: Size; open: (page: Page) => Promise<Locator> }[] = [
  ...[WIDE, SMALL, ZOOMED].map((size) => ({
    title: 'editing a contract with 50 required fields',
    size,
    open: async (page: Page) => {
      await openEdit(page, size);

      return names(page).last();
    },
  })),
  {
    title: 'reading a contract with 50 required fields',
    size: WIDE,
    open: async (page) => {
      await openRead(page, WIDE);

      return lastRow(page);
    },
  },
  {
    title: 'the chain detail, a message with 50 fields',
    size: WIDE,
    open: async (page) => {
      const big = (id: string) => [
        {
          id,
          form: 'async',
          name: 'Big',
          channel: 'orders',
          direction: 'forward',
          payload: fields({ isRequired: false }),
        },
      ];

      await openWorld(
        page,
        { ...QUEUE_WORLD, contracts: { ...QUEUE_WORLD.contracts, e_oq: big('a'), e_qb: big('b') } },
        { viewport: WIDE },
      );
      await clickEdge(page, 'e_oq');
      await clickEdge(page, 'e_qb', 'Shift');
      await enterContracts(page);
      await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
      await expect(contractsView(page)).toHaveAttribute('data-level', 'detail');

      return lastRow(page);
    },
  },
  {
    title: 'a list of 200 contracts',
    size: WIDE,
    open: async (page) => {
      const many = Array.from({ length: 200 }, (_, i) =>
        createHttpEntry(`c${i}`, { path: `/p${i}` }),
      );

      await openList(page, many, WIDE);

      return byTestId(page, 'contract-row').last();
    },
  },
];

for (const { title, size, open } of PLACES) {
  test(`the page is no taller or wider than the ${size.width} x ${size.height} window: ${title}`, async ({
    page,
  }) => {
    const last = await open(page);
    const start = await placeOf(contractsView(page));

    expectAreaScrolls(start);
    expectPageStill(start);
    const end = await areaToEnd(contractsView(page));

    expect(end.area.top).toBeGreaterThan(start.area.top);
    await expectWhole(last);
    expectPageStill(end);
  });
}

test('long field names scroll the table sideways, not the page or the view', async ({
  browser,
}) => {
  const measure = async (isRequired: boolean) => {
    const page = await browser.newPage({ locale: 'en-US' });

    await openRead(page, ZOOMED, fields({ isRequired, isLong: true }));
    await expect(contractsView(page).getByText('required', { exact: true })).toHaveCount(
      isRequired ? 50 : 0,
    );
    const table = contractsView(page)
      .getByRole('region')
      .filter({ has: page.locator('tbody') })
      .first();
    const moved = await table.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;

      return element.scrollLeft;
    });

    expect(moved, 'the table scrolled sideways').toBeGreaterThan(100);
    const place = await placeOf(contractsView(page));

    await page.close();

    return place;
  };

  const marked = await measure(true);
  const plain = await measure(false);

  expect.soft(marked.page.width).toBe(ZOOMED.width);
  expect.soft(marked.area.scrollWidth).toBe(plain.area.scrollWidth);
  expectPageStill(marked);
});

test('the first character in the bottom cell moves neither the page nor the view', async ({
  page,
}) => {
  await openEdit(page, WIDE);
  const cell = names(page).last();
  const before = await areaToEnd(contractsView(page));

  expectAreaScrolls(before);
  await expectWhole(cell);
  await cell.click();
  await page.keyboard.press('End');
  await page.keyboard.type('z');
  await expect(cell).toHaveValue('field_49z');
  const after = await placeOf(contractsView(page));

  expect(after.page.y, 'page scroll').toBe(0);
  expect(after.area.top, 'view scroll').toBe(before.area.top);
  expectPageStill(after);
});

test('wheel past the bottom of the view: the page stays put, the view is at the end', async ({
  page,
}) => {
  await openEdit(page, SMALL);
  const end = await areaToEnd(contractsView(page));

  expectAreaScrolls(end);
  await wheelDown(page, contractsView(page), 8);
  const after = await placeOf(contractsView(page));

  expect(after.page.y, 'page scroll').toBe(0);
  expect(after.area.top).toBe(end.area.top);
  expectPageStill(after);
});

test('Tab from the first field to the last: the page stays put, the bottom field is focused and visible', async ({
  page,
}) => {
  test.slow();
  await openEdit(page, SMALL);
  await names(page).first().click();
  const start = await placeOf(contractsView(page));
  const last = names(page).last();
  const focused = () => last.evaluate((element) => element === document.activeElement);

  for (let i = 0; i < 600; i++) {
    const isFocused = await focused();

    if (isFocused) {
      break;
    }

    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => window.scrollY), `page scroll, Tab ${i + 1}`).toBe(0);
  }

  await expect(last).toBeFocused();
  await expectWhole(last);
  const end = await placeOf(contractsView(page));

  expect(end.area.top).toBeGreaterThan(start.area.top);
  expect(end.page).toMatchObject({ y: 0, x: 0, header: 0 });
});

test('scroll keys move the view, past its border the page stays put', async ({ page }) => {
  await openRead(page, SMALL);
  await contractsView(page).getByRole('heading').first().click();
  const top = async () => (await placeOf(contractsView(page))).area.top;

  for (const key of ['PageDown', 'Space', 'End']) {
    const before = await top();

    await page.keyboard.press(key);
    await expect.poll(top, { message: key }).toBeGreaterThan(before);
  }

  for (const key of ['End', 'PageDown', 'Space', 'ArrowDown']) {
    await page.keyboard.press(key);
  }

  const end = await placeOf(contractsView(page));

  expect(end.area.top).toBeGreaterThanOrEqual(end.area.max - 1);
  expectPageStill(end);
  await page.keyboard.press('Home');
  await expect.poll(top, { message: 'Home' }).toBe(0);
});

test('the action row sticks to the top of the scrolled view', async ({ page }) => {
  await openEdit(page, WIDE);
  const back = page.getByRole('button', { name: /^Back to / });
  // The bar sticks to the very edge of the area: the padding of the area does not stay above it
  const gap = () =>
    back.evaluate((element) => {
      let bar: Element = element;

      while (getComputedStyle(bar).position !== 'sticky') {
        bar = bar.parentElement!;
      }

      let area = bar.parentElement!;

      while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
        area = area.parentElement!;
      }

      return bar.getBoundingClientRect().top - area.getBoundingClientRect().top;
    });

  await wheelDown(page, contractsView(page), 2);
  await expect
    .poll(async () => (await placeOf(contractsView(page))).area.top)
    .toBeGreaterThan(1000);
  expect(Math.abs(await gap())).toBeLessThan(0.5);
  await expectWhole(back);
  await back.click();
  await expect(contractsView(page)).toHaveAttribute('data-level', 'list');
});
