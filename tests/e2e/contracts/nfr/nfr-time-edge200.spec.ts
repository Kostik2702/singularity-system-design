// Typing and scrolling time on one connection with 200 contracts. See docs/code/testing.md, "tests/e2e/contracts:
// measurements".
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { blockOf, editor, rows, saved } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import {
  busyMs,
  calibrateClean,
  median,
  openCdp,
  putPair,
  nextTwoFrames,
  startLongTasks,
  stopLongTasks,
  verdict,
  type Machine,
} from '@tests/e2e/contracts/support/nfr';
import { p95 } from '@tests/e2e/contracts/support/measure';

test.use({ locale: 'en-US', actionTimeout: 30_000, navigationTimeout: 30_000 });

const CONTRACTS = 200;
const PRESSES = 50;
const WARM_PRESSES = 5;
const LIMIT = { median: 16, medianField: 22, p95: 50, task06: 100, task09: 50 } as const;

let CDP: CDPSession;
let MACHINE: Machine;

async function openList(page: Page): Promise<void> {
  await putPair(page, 'EDGE200');
  await saved(page);
  await page.locator('[data-testid=canvas-node][data-node-id="n_000"]').dispatchEvent('click');
  await page.locator('[data-testid=inspector-edge-row][data-edge-id="e_000"]').click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(byTestId(page, 'contracts-placeholder')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(CONTRACTS);
}

async function editBig(page: Page): Promise<void> {
  await rows(page).first().locator('[data-row-key]').click();
  await expect(byTestId(page, 'contract-detail')).toBeVisible();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  // Control that this is the big contract
  expect(
    await editor(page).getByRole('textbox', { name: 'Field', exact: true }).count(),
  ).toBeGreaterThanOrEqual(50);
}

/** Label for the test title, where the field is, and the limit of the median busy time of a press (ms) */
const FIELDS: [string, (page: Page) => Locator, number][] = [
  [
    'description',
    (page) => editor(page).getByRole('textbox', { name: 'Behavior', exact: true }),
    LIMIT.median,
  ],
  [
    'field name in a block of 50 fields',
    (page) => editor(page).getByRole('textbox', { name: 'Field', exact: true }).first(),
    LIMIT.medianField,
  ],
  // A cell of the same table as the field name, so the same limit
  [
    'field description in a block of 50 fields',
    (page) =>
      blockOf(editor(page), 'Request body')
        .getByRole('textbox', { name: 'Description', exact: true })
        .first(),
    LIMIT.medianField,
  ],
];

/** Busy time is TaskDuration from the press to two frames */
async function typing(
  page: Page,
  field: Locator,
  tag: string,
): Promise<{ busy: number[]; longs: number[] }> {
  await field.click();
  await page.keyboard.press('End');

  for (let i = 0; i < WARM_PRESSES; i++) {
    await page.keyboard.type('w');
  }

  await nextTwoFrames(page);
  const before = await field.inputValue();
  const busy: number[] = [];

  await startLongTasks(page);

  for (let i = 0; i < PRESSES; i++) {
    await nextTwoFrames(page);
    const baseline = await busyMs(CDP);

    await page.keyboard.type(tag[i % tag.length]!);
    await nextTwoFrames(page);
    busy.push((await busyMs(CDP)) - baseline);
  }

  const longs = await stopLongTasks(page, 'keep');

  // Control that typing was what got measured
  expect((await field.inputValue()).length).toBe(before.length + PRESSES);
  await saved(page);

  return { busy, longs };
}

test.beforeEach(async ({ page }) => {
  // An absolute limit holds only on the production build
  test.skip(
    test.info().project.name !== 'nfr-prod',
    'the absolute threshold needs a production build: npx playwright test -c playwright.nfr-prod.config.ts',
  );
  test.setTimeout(900_000);
  await openList(page);
  CDP = await openCdp(page);
  MACHINE = await calibrateClean(page, CDP, { label: 'NFR-EDGE200' });
});

for (const [label, fieldOf, medianLimit] of FIELDS) {
  test(`typing on EDGE200 (${label}): key press busy time, median ≤ ${medianLimit} ms`, async ({
    page,
  }) => {
    await editBig(page);

    await verdict({
      page,
      cdp: CDP,
      machine: MACHINE,
      name: `typing-median ${label}`,
      label: 'NFR-06',
      limit: medianLimit,
      what: `key press busy time (${label}), median, ms`,
      series: async (seriesNumber) => {
        const { busy, longs } = await typing(
          page,
          fieldOf(page),
          seriesNumber === 1 ? 'abcdefghij' : 'klmnopqrst',
        );

        console.log(
          `NFR-06 ${label} series=${seriesNumber} busy=${JSON.stringify(busy.map(Math.round))} median=${median(busy).toFixed(1)} p95=${p95(busy).toFixed(1)} longs=${JSON.stringify(longs.map(Math.round))}`,
        );

        return busy;
      },
    });
  });

  test(`typing on EDGE200 (${label}): key press busy time, 95th percentile ≤ 50 ms`, async ({
    page,
  }) => {
    await editBig(page);
    const { busy, longs } = await typing(page, fieldOf(page), 'abcdefghij');
    const limit = LIMIT.p95 * MACHINE.stretch;

    console.log(
      `NFR-06 ${label} p95 busy=${JSON.stringify(busy.map(Math.round))} p95=${p95(busy).toFixed(1)} limit=${Math.round(limit)} longs=${JSON.stringify(longs.map(Math.round))}`,
    );
    expect(p95(busy), `key press busy time (${label}), p95, ms`).toBeLessThanOrEqual(limit);
  });

  test(`typing on EDGE200 (${label}): no task > 100 ms over 50 key presses`, async ({ page }) => {
    await editBig(page);
    const { busy, longs } = await typing(page, fieldOf(page), 'abcdefghij');
    const limit = LIMIT.task06 * MACHINE.stretch;

    console.log(
      `NFR-06 ${label} tasks longs=${JSON.stringify(longs.map(Math.round))} limit=${Math.round(limit)} busy=${JSON.stringify(busy.map(Math.round))}`,
    );
    expect(
      longs.filter((duration) => duration > limit),
      `tasks > 100 ms over 50 key presses (${label})`,
    ).toEqual([]);
  });
}

/** Marks the scrolling ancestor of the list rows and returns how far it scrolls. */
function markListScroller(page: Page): Promise<number> {
  return page.evaluate(() => {
    let element: HTMLElement | null = document.querySelector('[data-testid=contract-row]');

    while (
      element &&
      !(
        element.scrollHeight > element.clientHeight + 1 &&
        /(auto|scroll)/.test(getComputedStyle(element).overflowY)
      )
    ) {
      element = element.parentElement;
    }

    if (!element) {
      throw new Error('the list rows have no scrollable ancestor');
    }

    element.setAttribute('data-nfr-scroll', '1');

    return element.scrollHeight - element.clientHeight;
  });
}

async function scroll(page: Page, { steps, delta }: { steps: number; delta: number }) {
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, delta);
    await nextTwoFrames(page);
  }
}

test('wheel scrolling of the EDGE200 list from top to bottom in ≈ 2 s has no tasks > 50 ms', async ({
  page,
}) => {
  const max = await markListScroller(page);

  expect(max, 'the list is longer than the window').toBeGreaterThan(2000);
  const list = page.locator('[data-nfr-scroll="1"]');
  const top = () => list.evaluate((element) => element.scrollTop);
  const bounds = (await list.boundingBox())!;

  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  const steps = 60; // Two frames a step: about 2 s at 60 frames a second
  const delta = Math.ceil(max / steps) + 20;
  const pass = (sign: 1 | -1) => scroll(page, { steps, delta: sign * delta });

  // Warm-up: down and back up
  await pass(1);
  await pass(-1);
  await expect.poll(top).toBe(0);
  const limit = LIMIT.task09 * MACHINE.stretch;

  for (let round = 1; round <= 2; round++) {
    await startLongTasks(page);
    const startedAt = Date.now();

    await pass(1);
    const wall = Date.now() - startedAt;
    const longs = await stopLongTasks(page, 'keep');

    await expect.poll(top, 'scrolling reached the end of the list').toBeGreaterThanOrEqual(max - 2);
    console.log(
      `NFR-09 pass=${round} wall=${wall} max=${max} delta=${delta} longs=${JSON.stringify(longs.map(Math.round))} limit=${Math.round(limit)}`,
    );
    expect(
      longs.filter((duration) => duration > limit),
      `tasks > 50 ms during scrolling (pass ${round})`,
    ).toEqual([]);
    await pass(-1);
    await expect.poll(top).toBe(0);
  }
});
